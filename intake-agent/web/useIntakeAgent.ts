import { MessageProcessor } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { HttpAgent, type AgentSubscriber } from "@ag-ui/client";
import { useCallback, useEffect, useRef, useState } from "react";

// Connects the page to the agent. AG-UI carries the conversation (text, tool
// calls, run lifecycle); A2UI surfaces ride inside it as "a2ui-surface"
// activities and are handed to the A2UI message processor, which owns their
// state. Button presses on a surface go back as the next AG-UI run.

const A2UI_ACTIVITY_TYPE = "a2ui-surface";
const A2UI_OPERATIONS_KEY = "a2ui_operations";

export type Item =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; name: string; done: boolean }
  | { kind: "surface"; id: string; surfaceId: string }
  | { kind: "error"; id: string; text: string };

type UiAction = { name: string; surfaceId: string; sourceComponentId: string; context: Record<string, unknown> };

export function useIntakeAgent() {
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<string | null>(null);
  const runningRef = useRef(false);
  const actionRef = useRef<(action: UiAction) => void>(() => {});

  const [agent] = useState(() => new HttpAgent({ url: "/agent", threadId: crypto.randomUUID() }));
  const [processor] = useState(
    () => new MessageProcessor([basicCatalog], (action) => actionRef.current(action as UiAction)),
  );

  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then((h) => setMode(h.mode))
      .catch(() => setMode("offline"));
  }, []);

  const run = useCallback(
    async (forwardedProps?: Record<string, unknown>) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setRunning(true);
      const fail = (text: string) => setItems((prev) => [...prev, { kind: "error", id: crypto.randomUUID(), text }]);

      const subscriber: AgentSubscriber = {
        onTextMessageStartEvent: ({ event }) =>
          setItems((prev) => [...prev, { kind: "assistant", id: event.messageId, text: "" }]),
        onTextMessageContentEvent: ({ event }) =>
          setItems((prev) =>
            prev.map((it) => (it.kind === "assistant" && it.id === event.messageId ? { ...it, text: it.text + event.delta } : it)),
          ),
        onToolCallStartEvent: ({ event }) =>
          setItems((prev) => [...prev, { kind: "tool", id: event.toolCallId, name: event.toolCallName, done: false }]),
        onToolCallResultEvent: ({ event }) =>
          setItems((prev) => prev.map((it) => (it.kind === "tool" && it.id === event.toolCallId ? { ...it, done: true } : it))),
        onActivitySnapshotEvent: ({ event }) => {
          if (event.activityType !== A2UI_ACTIVITY_TYPE) return;
          const operations = (event.content as Record<string, unknown>)[A2UI_OPERATIONS_KEY];
          const before = new Set(processor.model.surfacesMap.keys());
          try {
            processor.processMessages(operations as never);
          } catch (err) {
            fail(`The agent sent a UI this page could not render: ${err instanceof Error ? err.message : String(err)}`);
            return;
          }
          const created = [...processor.model.surfacesMap.keys()].filter((id) => !before.has(id));
          setItems((prev) => [...prev, ...created.map((surfaceId) => ({ kind: "surface" as const, id: `s-${surfaceId}`, surfaceId }))]);
        },
        onRunErrorEvent: ({ event }) => fail(event.message),
      };

      try {
        await agent.runAgent({ forwardedProps }, subscriber);
      } catch (err) {
        // A RUN_ERROR event was already shown by onRunErrorEvent; this covers
        // failures with no event, such as the server being unreachable.
        setItems((prev) =>
          prev.at(-1)?.kind === "error"
            ? prev
            : [...prev, { kind: "error", id: crypto.randomUUID(), text: err instanceof Error ? err.message : "The request failed." }],
        );
      } finally {
        runningRef.current = false;
        setRunning(false);
      }
    },
    [agent, processor],
  );

  const send = useCallback(
    (text: string) => {
      if (runningRef.current || !text.trim()) return;
      const id = crypto.randomUUID();
      agent.addMessage({ id, role: "user", content: text });
      setItems((prev) => [...prev, { kind: "user", id, text }]);
      void run();
    },
    [agent, run],
  );

  // A button press on a surface: forward it using the convention of the AG-UI
  // A2UI integration (forwardedProps.a2uiAction.userAction).
  actionRef.current = (action) => {
    void run({
      a2uiAction: {
        userAction: {
          name: action.name,
          surfaceId: action.surfaceId,
          sourceComponentId: action.sourceComponentId,
          context: action.context,
        },
      },
    });
  };

  return { items, running, mode, send, processor };
}
