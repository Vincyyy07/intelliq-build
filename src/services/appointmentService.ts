import { z } from "zod";
import type { TokenStatus } from "@/types";
import { apiRequest } from "./apiClient";
import { requireRole } from "./authService";
import { store } from "./store";

export type AppointmentStatus =
  | "BOOKED"
  | "CONFIRMED"
  | "CHECKED_IN"
  | "CANCELLED"
  | "EXPIRED"
  | "COMPLETED";

export const PRIORITY_OPTIONS = [
  { value: "REGULAR", label: "Regular" },
  { value: "SENIOR", label: "Senior Citizen" },
  { value: "DIFFERENTLY_ABLED", label: "Differently Abled" },
  { value: "EMERGENCY", label: "Emergency / Authorized" },
] as const;

export interface AppointmentSlot {
  id: string;
  counter_id: string | null;
  service_type: string;
  start_time: string;
  end_time: string;
  capacity: number;
  booked_count: number;
  remaining_capacity: number;
  status: string;
  created_at: string;
}

export interface Appointment {
  id: string;
  slot_id: string;
  customer_id: string;
  counter_id: string | null;
  token_id: string | null;
  product_count: number;
  priority_category: string;
  status: AppointmentStatus;
  checked_in_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  customer_name?: string | null;
  customer_email?: string | null;
  slot_start_time?: string | null;
  slot_end_time?: string | null;
  service_type?: string | null;
  counter_name?: string | null;
  counter_number?: number | null;
}

export interface CreateSlotInput {
  counter_id: string | null;
  service_type: string;
  start_time: string;
  end_time: string;
  capacity: number;
}

export interface CheckInTokenResponse {
  id: string;
  number: string;
  sequence: number;
  counter_id: string;
  customer_id: string;
  customer_name: string;
  product_count: number;
  service_type: string;
  priority_category: string;
  priority_score: number;
  is_virtual: boolean;
  status: TokenStatus;
  arrival_at: string;
  called_at: string | null;
  grace_expires_at: string | null;
  billing_at: string | null;
  completed_at: string | null;
  predicted_service_min: number;
  entry_wait_min: number;
  last_reported_wait_min: number;
  created_at: string;
  updated_at: string;
  position: number | null;
  people_ahead: number;
  estimated_wait_min: number | null;
}

export const bookAppointmentSchema = z.object({
  slot_id: z.string().min(1, "Select an appointment slot."),
  product_count: z
    .number({ error: "Enter the number of items." })
    .int("Use a whole number.")
    .min(1, "Enter at least 1 item.")
    .max(999, "Enter 999 items or fewer."),
  priority_category: z.string().min(1).max(40),
  notes: z.string().max(500, "Notes must be 500 characters or fewer.").optional(),
});

export const rescheduleAppointmentSchema = z.object({
  slot_id: z.string().min(1, "Select a time slot."),
  product_count: z
    .number({ error: "Enter the number of items." })
    .int("Use a whole number.")
    .min(1, "Enter at least 1 item.")
    .max(999, "Enter 999 items or fewer."),
  notes: z.string().max(500, "Notes must be 500 characters or fewer.").optional(),
});

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
export type RescheduleAppointmentInput = z.infer<
  typeof rescheduleAppointmentSchema
>;

export const appointmentService = {
  async listSlots(includeFull = true): Promise<AppointmentSlot[]> {
    const query = includeFull ? "?include_full=true" : "?include_full=false";
    return apiRequest<AppointmentSlot[]>(`/api/appointments/slots${query}`);
  },

  async myAppointments(): Promise<Appointment[]> {
    requireRole("customer");
    return apiRequest<Appointment[]>("/api/appointments/my-appointments");
  },

  async allAppointments(): Promise<Appointment[]> {
    requireRole("staff", "admin");
    return apiRequest<Appointment[]>("/api/appointments");
  },

  async createSlot(input: CreateSlotInput): Promise<AppointmentSlot> {
    requireRole("admin");
    return apiRequest<AppointmentSlot>("/api/appointments/slots", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async setSlotStatus(
    slotId: string,
    status: "OPEN" | "CLOSED",
  ): Promise<AppointmentSlot> {
    requireRole("admin");
    return apiRequest<AppointmentSlot>(`/api/appointments/slots/${slotId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async book(input: BookAppointmentInput): Promise<Appointment> {
    requireRole("customer");
    const valid = bookAppointmentSchema.parse(input);
    const trimmedNotes = valid.notes?.trim();
    const res = await apiRequest<Appointment>("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        slot_id: valid.slot_id,
        product_count: valid.product_count,
        priority_category: valid.priority_category,
        notes: trimmedNotes ? trimmedNotes : null,
      }),
    });
    await store.hydrate();
    return res;
  },

  async update(
    appointmentId: string,
    input: Partial<RescheduleAppointmentInput> & { counter_id?: string | null },
  ): Promise<Appointment> {
    requireRole("customer", "staff", "admin");
    const payload: Record<string, unknown> = {};
    if (input.slot_id !== undefined) payload.slot_id = input.slot_id;
    if (input.counter_id !== undefined) payload.counter_id = input.counter_id;
    if (input.product_count !== undefined)
      payload.product_count = input.product_count;
    if (input.notes !== undefined) payload.notes = input.notes.trim() || null;

    const res = await apiRequest<Appointment>(
      `/api/appointments/${appointmentId}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
    await store.hydrate();
    return res;
  },

  async accept(appointmentId: string): Promise<Appointment> {
    requireRole("staff", "admin");
    const res = await apiRequest<Appointment>(
      `/api/appointments/${appointmentId}/accept`,
      { method: "POST" },
    );
    await store.hydrate();
    return res;
  },

  async complete(appointmentId: string): Promise<Appointment> {
    requireRole("staff", "admin");
    const res = await apiRequest<Appointment>(
      `/api/appointments/${appointmentId}/complete`,
      { method: "POST" },
    );
    await store.hydrate();
    return res;
  },

  async staffCheckIn(appointmentId: string): Promise<CheckInTokenResponse> {
    requireRole("staff", "admin");
    const res = await apiRequest<CheckInTokenResponse>(
      `/api/appointments/${appointmentId}/staff-check-in`,
      { method: "POST" },
    );
    await store.hydrate();
    return res;
  },

  async cancel(appointmentId: string): Promise<Appointment> {
    requireRole("customer", "staff", "admin");
    const res = await apiRequest<Appointment>(
      `/api/appointments/${appointmentId}`,
      { method: "DELETE" },
    );
    await store.hydrate();
    return res;
  },

  async checkIn(appointmentId: string): Promise<CheckInTokenResponse> {
    requireRole("customer");
    const res = await apiRequest<CheckInTokenResponse>(
      `/api/appointments/${appointmentId}/check-in`,
      { method: "POST" },
    );
    await store.hydrate();
    return res;
  },
};

