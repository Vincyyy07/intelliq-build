export type Role = "customer" | "staff" | "admin";
export type TokenStatus =
  | "WAITING"
  | "CALLED"
  | "BILLING"
  | "SERVED"
  | "MISSED"
  | "CANCELLED";
export type CounterStatus = "ACTIVE" | "PAUSED";
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}
export interface Counter {
  id: string;
  number: number;
  name: string;
  status: CounterStatus;
  staffId: string | null;
  createdAt: number;
}
export interface Token {
  id: string;
  number: string;
  sequence: number;
  counterId: string;
  customerId: string;
  customerName: string;
  productCount: number;
  status: TokenStatus;
  arrivalAt: number;
  createdAt: number;
  updatedAt: number;
  calledAt?: number;
  billingAt?: number;
  completedAt?: number;
  entryWait: number;
  lastReportedWait: number;
  serviceType?: string;
  priorityCategory?: string;
  priorityScore?: number;
  isVirtual?: boolean;
  predictedServiceMin?: number;
  position?: number | null;
  peopleAhead?: number;
  estimatedWaitMin?: number | null;
}
export type NoticeKind =
  | "created"
  | "position"
  | "estimate"
  | "called"
  | "billing"
  | "served"
  | "paused"
  | "resumed"
  | "missed"
  | "cancelled";
export interface Notice {
  id: string;
  userId: string;
  kind: NoticeKind;
  title: string;
  body: string;
  at: number;
  read: boolean;
  tokenId?: string;
}
export interface QueueEvent {
  id: string;
  type: string;
  at: number;
  actorId: string;
  counterId?: string;
  tokenId?: string;
}
export interface DemoState {
  version: 1;
  generation: string;
  revision: number;
  createdAt: number;
  users: User[];
  counters: Counter[];
  tokens: Token[];
  events: QueueEvent[];
  notifications: Notice[];
  sequences: Record<string, number>;
  nextCounter: number;
}
export interface ScanReceipt {
  counterId: string;
  arrivalAt: number;
  userId: string;
  generation: string;
}
export interface QueueMetrics {
  position: number | null;
  ahead: number;
  wait: number | null;
  startAt: number | null;
}
export const isActiveToken = (t: Token) =>
  ["WAITING", "CALLED", "BILLING"].includes(t.status);
