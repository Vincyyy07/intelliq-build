import { test, expect } from "@playwright/test";

for (const useFallback of [false, true]) {
  test(`concurrent token allocation is serialized using ${useFallback ? "IndexedDB" : "Web Locks"}`, async ({
    page,
    context,
  }) => {
    if (useFallback)
      await context.addInitScript(() =>
        Object.defineProperty(navigator, "locks", { value: undefined }),
      );
    await page.goto("/");
    await page.waitForURL("**/customer/dashboard");
    await page.evaluate(async () => {
      const { queueService } = await import("/src/services/queueService.ts");
      await queueService.transition("seed-1-24", "CANCELLED");
    });
    const other = await context.newPage();
    await other.goto("/");
    await other.waitForURL("**/customer/dashboard");
    for (const tab of [page, other])
      await tab.evaluate(async () => {
        const { scanService, qrPayload } = await import(
          "/src/services/queueService.ts"
        );
        scanService.receive(qrPayload("c1"));
      });
    const results = await Promise.all(
      [page, other].map((tab) =>
        tab.evaluate(async () => {
          const { queueService } = await import(
            "/src/services/queueService.ts"
          );
          try {
            return (
              await queueService.generate({
                customerName: "Concurrency test",
                productCount: 3,
              })
            ).number;
          } catch (e) {
            return (e as Error).message;
          }
        }),
      ),
    );
    expect(results.filter((r) => r === "C1-025")).toHaveLength(1);
    expect(
      results.filter((r) => r.includes("already have an active token")),
    ).toHaveLength(1);
    const numbers = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("intelliq.workspace.v1")!).tokens.map(
        (t: { number: string }) => t.number,
      ),
    );
    expect(numbers.length).toBe(new Set(numbers).size);
  });
}

test("prediction accounts for elapsed service time, zero wait, pause, and FIFO order", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForURL("**/customer/dashboard");
  const values = await page.evaluate(async () => {
    const { predictionService, orderedQueue, tokenMetrics } = await import(
      "/src/services/predictionService.ts"
    );
    const { store } = await import("/src/services/store.ts");
    const s = store.get(),
      c = s.counters[0],
      now = Date.now(),
      items = orderedQueue(s, c.id);
    const began = {
      ...items[0],
      productCount: 6,
      status: "BILLING" as const,
      billingAt: now - 120000,
    };
    return {
      zero: predictionService.estimate(c, [], now),
      billRemaining: predictionService.estimate(c, [began], now),
      overdue: predictionService.estimate(
        c,
        [{ ...began, billingAt: now - 9999999 }],
        now,
      ),
      paused: predictionService.estimate({ ...c, status: "PAUSED" }, [], now),
      positions: items.map((t) => tokenMetrics(s, t, now).position),
      waits: items.map((t) => tokenMetrics(s, t, now).wait),
    };
  });
  expect(values).toEqual({
    zero: 0,
    billRemaining: 2,
    overdue: 0,
    paused: null,
    positions: [1, 2, 3],
    waits: [0, 4, 8],
  });
});

test("rejects invalid codes, expired scans, invalid state transitions, and a counter paused after scan", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForURL("**/customer/dashboard");
  const rejects = await page.evaluate(async () => {
    const { scanService, qrPayload } = await import(
      "/src/services/queueService.ts"
    );
    return [
      "not a checkout code",
      "null",
      qrPayload("unknown"),
      JSON.stringify({ type: "intelliq.counter", version: 2, counterId: "c1" }),
    ].map((raw) => {
      try {
        scanService.receive(raw);
        return false;
      } catch {
        return true;
      }
    });
  });
  expect(rejects).toEqual([true, true, true, true]);
  await page.evaluate(async () => {
    const { scanService, qrPayload, queueService } = await import(
      "/src/services/queueService.ts"
    );
    await queueService.transition("seed-1-24", "CANCELLED");
    scanService.receive(qrPayload("c1"));
  });
  const staff = await context.newPage();
  await staff.goto("/login");
  await staff.getByRole("button", { name: "Staff", exact: true }).click();
  const protections = await staff.evaluate(async () => {
    const { queueService } = await import("/src/services/queueService.ts");
    const { counterService } = await import("/src/services/counterService.ts");
    const attempts = [
      () => queueService.transition("seed-1-22", "SERVED"),
      () => queueService.transition("seed-1-23", "CALLED"),
      () => queueService.transition("seed-2-18", "SERVED"),
      () => counterService.save("Not authorized"),
    ];
    return Promise.all(
      attempts.map(async (fn) => {
        try {
          await fn();
          return false;
        } catch {
          return true;
        }
      }),
    );
  });
  expect(protections).toEqual([true, true, true, true]);
  await staff
    .getByRole("button", { name: "Pause counter", exact: true })
    .click();
  await staff
    .getByRole("dialog")
    .getByRole("button", { name: "Pause counter", exact: true })
    .click();
  const paused = await page.evaluate(async () => {
    const { queueService } = await import("/src/services/queueService.ts");
    try {
      await queueService.generate({ customerName: "Alex", productCount: 2 });
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  });
  expect(paused).toContain("paused");
  const expired = await page.evaluate(async () => {
    const { scanService } = await import("/src/services/queueService.ts");
    const r = JSON.parse(sessionStorage.getItem("intelliq.scan")!);
    r.arrivalAt -= 31 * 60000;
    sessionStorage.setItem("intelliq.scan", JSON.stringify(r));
    return scanService.current();
  });
  expect(expired).toBeNull();
});
