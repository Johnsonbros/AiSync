import { EventType, type BaseEvent } from "@ag-ui/core";
import { randomUUID } from "node:crypto";
import type { UiSpec } from "./a2ui.js";
import { runTool } from "./tools.js";
import type { AgentRun } from "./thread.js";

// Helpers that turn agent activity into AG-UI events. Both agents (Claude and
// the scripted one) go through these, so the browser sees the same protocol.

/** Activity type and payload key used by the AG-UI A2UI integration. */
export const A2UI_ACTIVITY_TYPE = "a2ui-surface";
export const A2UI_OPERATIONS_KEY = "a2ui_operations";

type Emit = (event: BaseEvent) => void;

/** Streams one assistant text message; call `end()` when it is complete. */
export function textMessage(emit: Emit) {
  const messageId = randomUUID();
  let open = false;
  return {
    write(delta: string) {
      if (!delta) return;
      if (!open) {
        emit({ type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" } as BaseEvent);
        open = true;
      }
      emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta } as BaseEvent);
    },
    end() {
      if (open) emit({ type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent);
      open = false;
    },
  };
}

/** Validate a UI spec and, if it is valid, send it to the browser as an A2UI surface. */
export function renderUi(run: AgentRun, spec: UiSpec): { ok: true; surfaceId: string } | { ok: false; errors: string[] } {
  const result = run.thread.surfaces.create(spec);
  if (!result.ok) return result;
  run.emit({
    type: EventType.ACTIVITY_SNAPSHOT,
    messageId: randomUUID(),
    activityType: A2UI_ACTIVITY_TYPE,
    content: { [A2UI_OPERATIONS_KEY]: result.messages },
    replace: true,
  } as BaseEvent);
  return { ok: true, surfaceId: result.surfaceId };
}

/** Run a business tool and report the call and its result as AG-UI tool events. */
export function callTool(run: AgentRun, name: string, input: unknown, toolCallId: string = randomUUID()) {
  const { emit } = run;
  emit({ type: EventType.TOOL_CALL_START, toolCallId, toolCallName: name } as BaseEvent);
  emit({ type: EventType.TOOL_CALL_ARGS, toolCallId, delta: JSON.stringify(input ?? {}) } as BaseEvent);
  emit({ type: EventType.TOOL_CALL_END, toolCallId } as BaseEvent);
  const outcome = runTool(name, input, run.thread);
  emit({
    type: EventType.TOOL_CALL_RESULT,
    toolCallId,
    messageId: randomUUID(),
    role: "tool",
    content: JSON.stringify(outcome.ok ? outcome.result : { error: outcome.error }),
  } as BaseEvent);
  return outcome;
}
