import type { BaseEvent } from "@ag-ui/core";
import type Anthropic from "@anthropic-ai/sdk";
import { SurfaceStore } from "./a2ui.js";
import type { ThreadData } from "./tools.js";

/** Everything the server remembers about one conversation (in memory only). */
export interface Thread extends ThreadData {
  id: string;
  surfaces: SurfaceStore;
  /** Claude conversation history, including tool calls and thinking blocks. */
  history: Anthropic.Beta.BetaMessageParam[];
  /** State for the scripted agent. */
  scripted: { step: "start" | "details" | "slots" | "done"; details?: Record<string, string> };
}

const threads = new Map<string, Thread>();

export function getThread(id: string): Thread {
  let t = threads.get(id);
  if (!t) {
    t = { id, surfaces: new SurfaceStore(), history: [], bookings: [], scripted: { step: "start" } };
    threads.set(id, t);
  }
  return t;
}

/** What the user did this turn: typed a message, or acted on a rendered surface. */
export type UserTurn =
  | { kind: "text"; text: string }
  | { kind: "action"; name: string; surfaceId: string; context: Record<string, unknown> };

export interface AgentRun {
  thread: Thread;
  turn: UserTurn;
  emit: (event: BaseEvent) => void;
  signal: AbortSignal;
}

export type Agent = (run: AgentRun) => Promise<void>;
