import {
  type DemoState,
  type Token,
  type TokenStatus,
  type User,
} from "@/types";
import { minute, uid } from "@/utils/format";

export function seedDemo(): DemoState {
  const now = Date.now(),
    day = 1440 * minute;
  const users: User[] = [
    {
      id: "customer",
      name: "Alex Morgan",
      email: "customer@intelliq.demo",
      role: "customer",
    },
    {
      id: "staff",
      name: "Sam Reed",
      email: "staff@intelliq.demo",
      role: "staff",
    },
    {
      id: "admin",
      name: "Jamie Brooks",
      email: "admin@intelliq.demo",
      role: "admin",
    },
    {
      id: "staff-2",
      name: "Mia Chen",
      email: "mia@intelliq.demo",
      role: "staff",
    },
    {
      id: "staff-3",
      name: "Noah Patel",
      email: "noah@intelliq.demo",
      role: "staff",
    },
    ...[
      "Olivia Bennett",
      "James Wilson",
      "Ava Thompson",
      "Ethan Davis",
      "Sofia Rivera",
      "Liam Parker",
      "Charlotte Lee",
      "Oliver Hayes",
    ].map((name, i) => ({
      id: `shopper-${i}`,
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@intelliq.demo`,
      role: "customer" as const,
    })),
  ];
  const counters = ["Express Checkout", "Main Checkout", "Family Checkout"].map(
    (name, i) => ({
      id: `c${i + 1}`,
      number: i + 1,
      name,
      staffId: i ? `staff-${i + 1}` : "staff",
      status: i === 2 ? ("PAUSED" as const) : ("ACTIVE" as const),
      createdAt: now - 8 * day,
    }),
  );
  const tokens: Token[] = [];
  const add = (
    counter: number,
    seq: number,
    who: string,
    items: number,
    at: number,
    status: TokenStatus,
    wait: number,
  ) => {
    const end = status === "SERVED" || status === "MISSED";
    const billing =
      status === "SERVED"
        ? at + wait * minute
        : status === "BILLING"
          ? now - minute
          : undefined;
    const completed = end ? at + (wait + 2) * minute : undefined;
    const t: Token = {
      id: `seed-${counter}-${seq}`,
      number: `C${counter}-${String(seq).padStart(3, "0")}`,
      sequence: seq,
      counterId: `c${counter}`,
      customerId: who,
      customerName: users.find((u) => u.id === who)!.name,
      productCount: items,
      arrivalAt: at,
      createdAt: at,
      updatedAt: completed ?? billing ?? at,
      status,
      entryWait: wait,
      lastReportedWait: wait,
      ...(billing ? { billingAt: billing, calledAt: billing - 10000 } : {}),
      ...(completed ? { completedAt: completed } : {}),
    };
    tokens.push(t);
    return t;
  };
  add(1, 4, "customer", 8, now - 6 * day, "SERVED", 4);
  add(3, 6, "customer", 12, now - 3 * day, "SERVED", 6);
  const previous = add(2, 11, "customer", 5, now - day, "SERVED", 3);
  for (let i = 0; i < 12; i++)
    add(
      (i % 2) + 1,
      12 + Math.floor(i / 2),
      `shopper-${i % 8}`,
      3 + i,
      now - (180 - i * 10) * minute,
      i === 5 ? "MISSED" : "SERVED",
      2 + (i % 5),
    );
  add(1, 21, "shopper-3", 4, now - 11 * minute, "SERVED", 7);
  add(1, 22, "shopper-0", 6, now - 10 * minute, "WAITING", 5);
  add(1, 23, "shopper-1", 9, now - 9 * minute, "WAITING", 7);
  const current = add(1, 24, "customer", 7, now - 8 * minute, "WAITING", 10);
  current.lastReportedWait = 8;
  current.updatedAt = now - 2 * minute;
  add(2, 18, "shopper-2", 8, now - 6 * minute, "BILLING", 5);
  add(2, 19, "shopper-4", 4, now - 4 * minute, "WAITING", 4);
  return {
    version: 1,
    generation: uid(),
    revision: 1,
    createdAt: now,
    users,
    counters,
    tokens,
    sequences: { c1: 24, c2: 19, c3: 6 },
    nextCounter: 4,
    events: tokens.map((t) => ({
      id: uid(),
      type: t.status,
      at: t.updatedAt,
      actorId: "demo-seed",
      tokenId: t.id,
      counterId: t.counterId,
    })),
    notifications: [
      {
        id: "notice-position",
        userId: "customer",
        kind: "position",
        title: "Your queue is moving",
        body: "You're now 3rd in line at Counter 01.",
        at: now - 2 * minute,
        read: false,
        tokenId: current.id,
      },
      {
        id: "notice-created",
        userId: "customer",
        kind: "created",
        title: "Token generated",
        body: "Your token C1-024 is ready to track.",
        at: now - 8 * minute,
        read: false,
        tokenId: current.id,
      },
      {
        id: "notice-served",
        userId: "customer",
        kind: "served",
        title: "Checkout completed",
        body: "Your last visit was marked as served.",
        at: previous.completedAt!,
        read: true,
        tokenId: previous.id,
      },
    ],
  };
}
