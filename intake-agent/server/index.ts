import { EventType, type BaseEvent } from "@ag-ui/core";
import { EventEncoder } from "@ag-ui/encoder";
import Anthropic from "@anthropic-ai/sdk";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";
import { getThread, type Agent, type UserTurn } from "./thread.js";
import { scriptedAgent } from "./scripted.js";

// The AG-UI endpoint. A browser POSTs a RunAgentInput to /agent and gets back
// a server-sent stream of AG-UI events: text, tool calls, and A2UI surfaces.

const PORT = Number(process.env.PORT ?? 8787);

/** The parts of an AG-UI RunAgentInput this server reads. */
const RunInput = z.object({
  threadId: z.string().min(1),
  runId: z.string().min(1),
  messages: z.array(z.record(z.unknown())).default([]),
  forwardedProps: z.unknown().optional(),
});

type Mode = "claude" | "scripted";
const mode: Mode =
  process.env.AGENT_MODE === "claude" || process.env.AGENT_MODE === "scripted"
    ? process.env.AGENT_MODE
    : process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN
      ? "claude"
      : "scripted";

// Loaded lazily so the scripted demo starts without any credentials.
const agent: Agent = mode === "claude" ? (await import("./claude.js")).claudeAgent : scriptedAgent;

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Work out what the user did this turn from the AG-UI run input. */
export function userTurn(input: { messages: unknown[]; forwardedProps?: unknown }): UserTurn | null {
  // A click on a rendered surface arrives as forwardedProps.a2uiAction, the
  // convention the AG-UI A2UI integration uses for renderer-to-agent actions.
  const action = (input.forwardedProps as { a2uiAction?: { userAction?: Record<string, unknown> } } | undefined)
    ?.a2uiAction?.userAction;
  if (action && typeof action.name === "string") {
    return {
      kind: "action",
      name: action.name,
      surfaceId: String(action.surfaceId ?? ""),
      context: (action.context ?? {}) as Record<string, unknown>,
    };
  }
  const last = input.messages.at(-1) as { role?: string; content?: unknown } | undefined;
  if (last?.role === "user" && typeof last.content === "string" && last.content.trim()) {
    return { kind: "text", text: last.content };
  }
  return null;
}

function describeFailure(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The server's Anthropic credentials were rejected.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy right now. Please try again in a moment.";
  if (err instanceof Anthropic.APIError) return `The model request failed (${err.status ?? "network"}).`;
  return err instanceof Error ? err.message : "Unexpected error";
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, mode }));
    return;
  }
  if (req.method !== "POST" || req.url !== "/agent") {
    res.writeHead(404).end();
    return;
  }

  let input;
  try {
    input = RunInput.parse(await readJson(req));
  } catch {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Body must be an AG-UI RunAgentInput" }));
    return;
  }

  const encoder = new EventEncoder({ accept: req.headers.accept });
  res.writeHead(200, {
    "content-type": encoder.getContentType(),
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const emit = (event: BaseEvent) => {
    if (!res.writableEnded) res.write(encoder.encode(event));
  };
  const abort = new AbortController();
  res.on("close", () => abort.abort());

  const { threadId, runId } = input;
  emit({ type: EventType.RUN_STARTED, threadId, runId } as BaseEvent);
  try {
    const turn = userTurn(input);
    if (!turn) throw new Error("The run has no user message or UI action to respond to.");
    await agent({ thread: getThread(threadId), turn, emit, signal: abort.signal });
    emit({ type: EventType.RUN_FINISHED, threadId, runId } as BaseEvent);
  } catch (err) {
    if (!abort.signal.aborted) {
      console.error(`[run ${runId}]`, err);
      emit({ type: EventType.RUN_ERROR, message: describeFailure(err) } as BaseEvent);
    }
  }
  res.end();
});

server.listen(PORT, () => {
  console.log(`Intake agent (${mode} mode) listening on http://localhost:${PORT}`);
  if (mode === "scripted") {
    console.log("No Anthropic credentials found: running the scripted demo. Set ANTHROPIC_API_KEY (or AGENT_MODE=claude after `ant auth login`) to use Claude.");
  }
});
