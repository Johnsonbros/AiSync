import Anthropic from "@anthropic-ai/sdk";
import { catalogReference } from "./a2ui.js";
import { business } from "./business.js";
import { callTool, renderUi, textMessage } from "./events.js";
import { tools as businessTools } from "./tools.js";
import type { Agent, UserTurn } from "./thread.js";

// The real agent: Claude decides what to say, which business tool to call and
// what UI to show next. It never writes HTML or code; it calls `render_ui`
// with A2UI components, which the server validates before the browser sees them.

const MODEL = process.env.INTAKE_MODEL ?? "claude-opus-5-5";
const EFFORT = (process.env.INTAKE_EFFORT ?? "low") as "low" | "medium" | "high";
const MAX_STEPS = 8;

const client = new Anthropic();

const RENDER_UI = "render_ui";

const tools: Anthropic.Beta.BetaTool[] = [
  ...businessTools.map(
    (t): Anthropic.Beta.BetaTool => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Beta.BetaTool["input_schema"],
      strict: true,
    }),
  ),
  {
    name: RENDER_UI,
    description:
      "Show the customer an interactive surface (form, choices, quote, summary, confirmation) built from A2UI 1.0 components. The surface appears below your message. Use it whenever you need structured input or want to present options or a result. After calling it, end your turn and wait: the customer's button press comes back to you as a <ui_action> message carrying the action name and context you defined.",
    // The server validates the full input against the catalog, so the large
    // components array can stream as it is generated.
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        components: {
          type: "array",
          description:
            'Flat list of A2UI components. Each has a unique "id" and a "component" type from the catalog; containers refer to children by id. Exactly one component must have the id "root".',
          items: { type: "object" },
        },
        dataModel: {
          type: "object",
          description:
            'Initial data the components bind to with {"@path": "/..."}. Give every bound input a starting value (empty string, false, or a list for ChoicePicker).',
        },
      },
      required: ["components", "dataModel"],
    },
  },
];

const system: Anthropic.Beta.BetaTextBlockParam[] = [
  {
    type: "text",
    text: `You are the booking assistant for ${business.name}, a ${business.trade} company. You help a customer describe their problem, check that the company serves their address, give a price range, and book an appointment.

The customer is in a chat window that can show interactive surfaces. Typing answers one at a time is slow for them, so collect structured information with ${RENDER_UI} rather than by asking a string of questions: one form for their details, a picker for appointment times, a summary card for the confirmed booking. Shape each surface to what you still need. If the customer already told you something, don't ask for it again; pre-fill it or leave the field out.

How a turn works:
- Write one or two short sentences, then call ${RENDER_UI} if a surface helps. Don't repeat in text what the surface shows.
- Give each Button an action event with a clear name and put every value you need into its context as {"@path": ...} bindings. That context is the only thing you get back; you cannot read the form otherwise.
- After ${RENDER_UI} succeeds, stop and wait for the customer. If it returns errors, fix the components and call it again.
- Text supports Markdown, so use "### Heading" for a surface title.

Facts come from tools, never from memory: service area, prices, open slots and bookings. Prices are estimates, so present them as a range. Call book_appointment only after the customer has picked a slot and you have their name, phone and address; then show a confirmation surface with the confirmation number.

Services you can quote: ${business.services.map((s) => `${s.id} (${s.label})`).join(", ")}.

For a gas smell, flooding near electrics or anything else that sounds dangerous, tell the customer to leave the area and call emergency services before anything else.

# A2UI 1.0 catalog

These are the only components and functions the customer's screen can render.

${catalogReference()}`,
    cache_control: { type: "ephemeral" },
  },
];

function describeTurn(turn: UserTurn): string {
  if (turn.kind === "text") return turn.text;
  return `<ui_action surface="${turn.surfaceId}" name="${turn.name}">${JSON.stringify(turn.context)}</ui_action>`;
}

export const claudeAgent: Agent = async (run) => {
  const { thread } = run;
  thread.history.push({ role: "user", content: describeTurn(run.turn) });
  let malformedRetries = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    const say = textMessage(run.emit);
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 16000,
        system,
        tools,
        messages: thread.history,
        output_config: { effort: EFFORT },
        // If a safety classifier declines a request, let the API retry it on a
        // fallback model instead of failing the customer's turn.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { signal: run.signal },
    );
    stream.on("text", (delta) => say.write(delta));

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
    } catch (err) {
      say.end();
      // With eager input streaming a tool input can arrive unparseable; that
      // (and a dropped connection) is worth one more try. API errors are not.
      if (err instanceof Anthropic.APIError || run.signal.aborted || malformedRetries++ >= 2) throw err;
      continue;
    }
    say.end();

    if (message.stop_reason === "refusal") {
      const note = textMessage(run.emit);
      note.write("Sorry, I can't help with that request. For anything urgent, please call the office.");
      note.end();
      return;
    }
    if (message.stop_reason === "max_tokens") {
      throw new Error("The model's reply was cut off (max_tokens).");
    }

    thread.history.push({ role: "assistant", content: message.content });

    const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (calls.length === 0) return;

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      if (call.name === RENDER_UI) {
        const input = (call.input ?? {}) as { components?: unknown; dataModel?: unknown };
        const rendered = renderUi(run, {
          components: input.components as Array<Record<string, unknown>>,
          dataModel: (input.dataModel ?? {}) as Record<string, unknown>,
        });
        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          is_error: !rendered.ok,
          content: rendered.ok
            ? `Shown to the customer as surface ${rendered.surfaceId}. End your turn and wait for their action.`
            : `The surface was NOT shown. Fix these errors and call ${RENDER_UI} again:\n${rendered.errors.join("\n")}`,
        });
        continue;
      }
      const outcome = callTool(run, call.name, call.input, call.id);
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        is_error: !outcome.ok,
        content: JSON.stringify(outcome.ok ? outcome.result : { error: outcome.error }),
      });
    }
    thread.history.push({ role: "user", content: results });
  }
  throw new Error(`The agent did not finish within ${MAX_STEPS} steps.`);
};
