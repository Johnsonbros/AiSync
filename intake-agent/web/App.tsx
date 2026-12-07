import { renderMarkdown } from "@a2ui/markdown-it";
import { A2uiSurface, MarkdownContext } from "@a2ui/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useIntakeAgent, type Item } from "./useIntakeAgent";

const TOOL_LABELS: Record<string, string> = {
  check_service_area: "Checked service area",
  get_quote: "Looked up pricing",
  get_availability: "Checked the schedule",
  book_appointment: "Booked the appointment",
};

const STARTERS = ["My kitchen sink is clogged", "Water heater is leaking", "I need a quote for a running toilet"];

export function App() {
  const { items, running, mode, send, processor } = useIntakeAgent();
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items, running]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(draft);
    setDraft("");
  };

  // Only the newest surface accepts input; earlier ones stay as a record.
  const lastSurface = items.findLast((it) => it.kind === "surface")?.id;

  const renderItem = (item: Item) => {
    switch (item.kind) {
      case "user":
        return <div className="bubble user">{item.text}</div>;
      case "assistant":
        return item.text ? <div className="bubble assistant">{item.text}</div> : null;
      case "tool":
        return (
          <div className="tool" data-done={item.done}>
            {item.done ? "✓" : "…"} {TOOL_LABELS[item.name] ?? item.name}
          </div>
        );
      case "error":
        return (
          <div className="error" role="alert">
            {item.text}
          </div>
        );
      case "surface": {
        const surface = processor.model.surfacesMap.get(item.surfaceId);
        if (!surface) return null;
        const locked = item.id !== lastSurface || running;
        return (
          <div className="surface" data-locked={locked} inert={locked}>
            <MarkdownContext.Provider value={renderMarkdown}>
              <A2uiSurface surface={surface} />
            </MarkdownContext.Provider>
          </div>
        );
      }
    }
  };

  return (
    <div className="app">
      <header>
        <div>
          <h1>Intake agent</h1>
          <p>The agent builds each form and card itself (A2UI), streamed over AG-UI.</p>
        </div>
        {mode && (
          <span className="mode" data-mode={mode}>
            {mode === "claude" ? "Claude" : mode === "scripted" ? "Scripted demo" : "Server offline"}
          </span>
        )}
      </header>

      <main>
        {items.length === 0 && (
          <div className="empty">
            <p>Describe a plumbing problem to start.</p>
            <div className="starters">
              {STARTERS.map((s) => (
                <button key={s} type="button" onClick={() => send(s)} disabled={running}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {items.map((item) => (
          <div key={item.id} className={`row ${item.kind}`}>
            {renderItem(item)}
          </div>
        ))}
        {running && <div className="row typing">Working…</div>}
        <div ref={endRef} />
      </main>

      <form className="composer" onSubmit={submit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type a message"
          aria-label="Message"
        />
        <button type="submit" disabled={running || !draft.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
