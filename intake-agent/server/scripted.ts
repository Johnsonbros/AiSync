import { business } from "./business.js";
import { callTool, renderUi, textMessage } from "./events.js";
import type { UiSpec } from "./a2ui.js";
import type { Agent, AgentRun } from "./thread.js";

// A fixed walk through the intake flow that needs no API key. It exists so the
// A2UI + AG-UI plumbing can be run and tested on its own: it emits the same
// events, calls the same tools and renders through the same validation as the
// Claude agent, but every UI below is written by hand instead of generated.

const required = (path: string, message: string) => ({
  condition: { "@call": "required", args: { value: { "@path": path } } },
  message,
});

function detailsForm(): UiSpec {
  return {
    components: [
      { id: "root", component: "Card", child: "col" },
      { id: "col", component: "Column", children: ["title", "name", "phone", "address", "zip", "service", "issue", "emergency", "submit"] },
      { id: "title", component: "Text", text: "### Tell us about the job" },
      { id: "name", component: "TextField", label: "Full name", value: { "@path": "/form/name" }, "@checks": [required("/form/name", "Please enter your name.")] },
      { id: "phone", component: "TextField", label: "Phone", value: { "@path": "/form/phone" }, "@checks": [required("/form/phone", "Please enter a phone number.")] },
      { id: "address", component: "TextField", label: "Street address", value: { "@path": "/form/address" } },
      {
        id: "zip",
        component: "TextField",
        label: "ZIP code",
        value: { "@path": "/form/zip" },
        "@checks": [
          {
            condition: { "@call": "regex", args: { value: { "@path": "/form/zip" }, pattern: "^\\d{5}$" } },
            message: "Enter a 5-digit ZIP code.",
          },
        ],
      },
      {
        id: "service",
        component: "ChoicePicker",
        label: "What do you need help with?",
        variant: "mutuallyExclusive",
        options: business.services.map((s) => ({ label: s.label, value: s.id })),
        value: { "@path": "/form/service" },
      },
      { id: "issue", component: "TextField", label: "Describe the problem", variant: "longText", value: { "@path": "/form/issue" } },
      { id: "emergency", component: "CheckBox", label: "This is an emergency (same-day visit)", value: { "@path": "/form/emergency" } },
      {
        id: "submit",
        component: "Button",
        variant: "primary",
        child: "submitLabel",
        action: {
          event: {
            name: "submit_details",
            context: {
              name: { "@path": "/form/name" },
              phone: { "@path": "/form/phone" },
              address: { "@path": "/form/address" },
              zip: { "@path": "/form/zip" },
              service: { "@path": "/form/service" },
              issue: { "@path": "/form/issue" },
              emergency: { "@path": "/form/emergency" },
            },
          },
        },
      },
      { id: "submitLabel", component: "Text", text: "Get my quote" },
    ],
    dataModel: {
      form: { name: "", phone: "", address: "", zip: "", service: [business.services[0].id], issue: "", emergency: false },
    },
  };
}

function quoteAndSlots(quote: { service: string; low: number; high: number; note: string }, slots: { id: string; label: string }[]): UiSpec {
  return {
    components: [
      { id: "root", component: "Card", child: "col" },
      { id: "col", component: "Column", children: ["title", "price", "note", "divider", "slot", "book"] },
      { id: "title", component: "Text", text: { "@call": "formatString", args: { value: "### ${/quote/service}" } } },
      {
        id: "price",
        component: "Text",
        text: {
          "@call": "formatString",
          args: { value: "**${formatCurrency(value: ${/quote/low}, currency: 'USD')} – ${formatCurrency(value: ${/quote/high}, currency: 'USD')}** typical range" },
        },
      },
      { id: "note", component: "Text", variant: "caption", text: { "@path": "/quote/note" } },
      { id: "divider", component: "Divider" },
      {
        id: "slot",
        component: "ChoicePicker",
        label: "Pick an arrival window",
        variant: "mutuallyExclusive",
        options: slots.map((s) => ({ label: s.label, value: s.id })),
        value: { "@path": "/pick/slot" },
      },
      {
        id: "book",
        component: "Button",
        variant: "primary",
        child: "bookLabel",
        action: { event: { name: "book_slot", context: { slot: { "@path": "/pick/slot" } } } },
      },
      { id: "bookLabel", component: "Text", text: "Book this time" },
    ],
    dataModel: { quote, pick: { slot: [slots[0].id] } },
  };
}

function confirmation(data: Record<string, string>): UiSpec {
  return {
    components: [
      { id: "root", component: "Card", child: "col" },
      { id: "col", component: "Column", children: ["head", "when", "where", "ref"] },
      { id: "head", component: "Row", align: "center", children: ["icon", "title"] },
      { id: "icon", component: "Icon", name: "check" },
      { id: "title", component: "Text", text: "### You're booked" },
      { id: "when", component: "Text", text: { "@call": "formatString", args: { value: "**When:** ${/when}" } } },
      { id: "where", component: "Text", text: { "@call": "formatString", args: { value: "**Where:** ${/where}" } } },
      { id: "ref", component: "Text", variant: "caption", text: { "@call": "formatString", args: { value: "Confirmation ${/confirmation}" } } },
    ],
    dataModel: data,
  };
}

/** A ChoicePicker value arrives as a list; the flow only ever needs the first entry. */
const first = (v: unknown) => String(Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

function mustRender(run: AgentRun, spec: UiSpec) {
  const result = renderUi(run, spec);
  if (!result.ok) throw new Error(`Scripted UI failed validation: ${result.errors.join("; ")}`);
}

export const scriptedAgent: Agent = async (run) => {
  const { thread, turn } = run;
  const say = textMessage(run.emit);
  const state = thread.scripted;

  if (turn.kind === "action" && turn.name === "submit_details" && state.step === "details") {
    const c = turn.context;
    const details = {
      name: String(c.name ?? ""),
      phone: String(c.phone ?? ""),
      address: `${String(c.address ?? "")} ${String(c.zip ?? "")}`.trim(),
      zip: String(c.zip ?? ""),
      service: first(c.service),
      issue: String(c.issue ?? ""),
    };
    const area = callTool(run, "check_service_area", { zip: details.zip });
    if (!area.ok) {
      say.write("That ZIP code doesn't look right. Please enter five digits and send the form again.");
      say.end();
      mustRender(run, detailsForm());
      return;
    }
    if (!(area.result as { covered: boolean }).covered) {
      say.write(`Sorry, ${details.zip} is outside our service area, so I can't book this one online.`);
      say.end();
      state.step = "done";
      return;
    }
    const quote = callTool(run, "get_quote", { service_id: details.service, emergency: c.emergency === true });
    const slots = callTool(run, "get_availability", {});
    if (!quote.ok || !slots.ok) throw new Error("Demo tools failed");
    state.details = details;
    state.step = "slots";
    say.write(`Thanks, ${details.name || "there"}. We cover ${details.zip}. Here's the typical price and the next open times.`);
    say.end();
    mustRender(run, quoteAndSlots(quote.result as never, (slots.result as { slots: never[] }).slots));
    return;
  }

  if (turn.kind === "action" && turn.name === "book_slot" && state.step === "slots" && state.details) {
    const d = state.details;
    const booked = callTool(run, "book_appointment", {
      name: d.name,
      phone: d.phone,
      address: d.address,
      service_id: d.service,
      issue: d.issue,
      slot_id: first(turn.context.slot),
    });
    const result = booked.ok ? (booked.result as { booked: boolean; confirmation?: string; slot?: string }) : null;
    if (!result?.booked) {
      say.write("I couldn't book that. Please check your details (name, phone and address are needed) and start again.");
      say.end();
      state.step = "details";
      mustRender(run, detailsForm());
      return;
    }
    state.step = "done";
    say.write("All set. A technician will call before arriving.");
    say.end();
    mustRender(run, confirmation({ when: result.slot!, where: d.address, confirmation: result.confirmation! }));
    return;
  }

  if (state.step === "start" || state.step === "done") {
    state.step = "details";
    say.write(`Hi, this is the booking assistant for ${business.name}. Fill this in and I'll get you a price range and the next open times.`);
    say.end();
    mustRender(run, detailsForm());
    return;
  }

  say.write("I'm running in scripted demo mode, so I can only follow the form above. Start the server with an Anthropic API key to chat freely.");
  say.end();
};
