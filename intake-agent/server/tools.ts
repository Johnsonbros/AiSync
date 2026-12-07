import { z } from "zod";
import { business } from "./business.js";

// The business tools the agent can call. They return demo data; in a real
// deployment each `run` would call the tenant's scheduling/CRM system.

export interface ToolDef<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  /** JSON Schema sent to the model. Kept by hand so it can be `strict`. */
  inputSchema: Record<string, unknown>;
  run: (input: z.infer<S>, thread: ThreadData) => unknown;
}

/** Per-conversation storage the tools may write to. */
export interface ThreadData {
  bookings: Booking[];
}

export interface Booking {
  confirmation: string;
  name: string;
  phone: string;
  address: string;
  serviceId: string;
  issue: string;
  slotId: string;
  slotLabel: string;
}

const serviceIds = business.services.map((s) => s.id) as [string, ...string[]];

function tool<S extends z.ZodTypeAny>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

/** The next three working days, each with the windows that are still open. */
export function openSlots(now = new Date()) {
  const slots: { id: string; label: string }[] = [];
  const day = new Date(now);
  while (slots.length < business.windows.length * 3) {
    day.setDate(day.getDate() + 1);
    if (day.getDay() === 0) continue; // closed Sundays
    const date = day.toISOString().slice(0, 10);
    const pretty = day.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    for (const w of business.windows) {
      // Deterministic "already taken" pattern so the demo looks realistic.
      if ((day.getDate() + w.id.length) % 4 === 0) continue;
      slots.push({ id: `${date}_${w.id}`, label: `${pretty}, ${w.label}` });
    }
  }
  return slots.slice(0, 6);
}

export const tools: ToolDef<any>[] = [
  tool({
    name: "check_service_area",
    description:
      "Check whether the company serves a US ZIP code. Call this before quoting or offering appointment times.",
    schema: z.object({ zip: z.string().regex(/^\d{5}$/) }),
    inputSchema: {
      type: "object",
      properties: { zip: { type: "string", description: "5-digit ZIP code" } },
      required: ["zip"],
      additionalProperties: false,
    },
    run: ({ zip }) => ({
      zip,
      covered: business.serviceZipPrefixes.some((p) => zip.startsWith(p)),
    }),
  }),
  tool({
    name: "get_quote",
    description:
      "Get the typical price range for a service. The range is an estimate, not a fixed price.",
    schema: z.object({ service_id: z.enum(serviceIds), emergency: z.boolean() }),
    inputSchema: {
      type: "object",
      properties: {
        service_id: { type: "string", enum: serviceIds },
        emergency: { type: "boolean", description: "True for a same-day emergency visit" },
      },
      required: ["service_id", "emergency"],
      additionalProperties: false,
    },
    run: ({ service_id, emergency }) => {
      const s = business.services.find((x) => x.id === service_id)!;
      const fee = emergency ? business.emergencyFee : 0;
      return {
        service: s.label,
        low: s.low + fee,
        high: s.high + fee,
        currency: "USD",
        note: "Estimate only. The technician confirms the price on site before starting.",
      };
    },
  }),
  tool({
    name: "get_availability",
    description: "List the open appointment windows over the next few working days.",
    schema: z.object({}),
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    run: () => ({ slots: openSlots() }),
  }),
  tool({
    name: "book_appointment",
    description:
      "Book an appointment. Only call this after the customer has confirmed the slot and their details. slot_id must be an id returned by get_availability.",
    schema: z.object({
      name: z.string().min(1),
      phone: z.string().min(7),
      address: z.string().min(3),
      service_id: z.enum(serviceIds),
      issue: z.string(),
      slot_id: z.string(),
    }),
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        address: { type: "string", description: "Street address including ZIP" },
        service_id: { type: "string", enum: serviceIds },
        issue: { type: "string", description: "The problem in the customer's words" },
        slot_id: { type: "string" },
      },
      required: ["name", "phone", "address", "service_id", "issue", "slot_id"],
      additionalProperties: false,
    },
    run: (input, thread) => {
      const slot = openSlots().find((s) => s.id === input.slot_id);
      if (!slot) return { booked: false, error: "That slot is not available. Offer the open slots again." };
      const booking: Booking = {
        confirmation: `HP-${1001 + thread.bookings.length}`,
        name: input.name,
        phone: input.phone,
        address: input.address,
        serviceId: input.service_id,
        issue: input.issue,
        slotId: slot.id,
        slotLabel: slot.label,
      };
      thread.bookings.push(booking);
      return { booked: true, confirmation: booking.confirmation, slot: slot.label };
    },
  }),
];

export type ToolOutcome = { ok: true; result: unknown } | { ok: false; error: string };

/** Validate the input against the tool's schema, then run it. */
export function runTool(name: string, input: unknown, thread: ThreadData): ToolOutcome {
  const def = tools.find((t) => t.name === name);
  if (!def) return { ok: false, error: `Unknown tool: ${name}` };
  const parsed = def.schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: `Invalid input: ${parsed.error.issues.map((i: z.ZodIssue) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  }
  return { ok: true, result: def.run(parsed.data, thread) };
}
