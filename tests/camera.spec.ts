import { test, expect } from "@playwright/test";

test("camera scanner decodes a live QR frame and releases the media stream", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForURL("**/customer/dashboard");
  await page
    .getByRole("link", { name: "Scan Checkout QR", exact: true })
    .click();
  await page.getByRole("button", { name: "Demo QR", exact: true }).click();
  await page.getByLabel("Demo QR counter").selectOption("c2");
  const image = await page
    .locator(".qr-paper canvas")
    .evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
  // A real MediaStream carries synthetic QR frames through the camera decoder.
  await page.evaluate(async (image) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d")!,
      img = new Image();
    img.src = image;
    await img.decode();
    const draw = () => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 640, 480);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 180, 100, 280, 280);
    };
    draw();
    const stream = canvas.captureStream(12),
      timer = setInterval(draw, 80);
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => stream,
    });
    const check = setInterval(() => {
      if (stream.getVideoTracks().every((t) => t.readyState === "ended")) {
        document.body.dataset.cameraReleased = "true";
        clearInterval(timer);
        clearInterval(check);
      }
    }, 100);
    setTimeout(() => {
      clearInterval(timer);
      clearInterval(check);
    }, 15000);
  }, image);
  const count = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("intelliq.workspace.v1")!).tokens.length,
  );
  await page
    .getByRole("button", { name: "Camera scanner", exact: true })
    .click();
  await expect(page.locator(".detected-panel")).toContainText("Main Checkout");
  await expect(page.locator("body")).toHaveAttribute(
    "data-camera-released",
    "true",
  );
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("intelliq.workspace.v1")!).tokens
          .length,
    ),
  ).toBe(count);
});
