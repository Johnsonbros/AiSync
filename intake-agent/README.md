# Intake agent (A2UI + AG-UI prototype)

A chat agent for a service business that builds its own interface. Instead of
asking a customer ten questions one at a time, the agent sends a form, a quote
card with appointment times, and a booking confirmation, and the page renders
them as real components.

- **A2UI 1.0** is the format of that interface: a flat list of components from
  a catalog the browser already knows, plus a data model. It is data, not code.
- **AG-UI** is the wire between browser and agent: one HTTP request per turn,
  answered by a stream of events (text, tool calls, A2UI surfaces).
- **Claude** is the agent. It calls business tools for facts and a `render_ui`
  tool to show a surface.

All business data here (company, prices, appointment slots) is made up.

## Run it

Requires Node 22 or later.

```bash
cd intake-agent
npm install
npm run dev        # server on :8787, web app on http://localhost:5173
```

Without Anthropic credentials the server runs a **scripted demo**: a fixed walk
through the same flow with hand-written surfaces, useful for checking the
plumbing. To let Claude drive, give the server credentials and restart:

```bash
ant auth login && AGENT_MODE=claude npm run dev   # browser sign-in
# or
ANTHROPIC_API_KEY=... npm run dev
```

The badge in the page header shows which mode is running.

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_MODE` | `claude` if a key is set, else `scripted` | Force a mode |
| `INTAKE_MODEL` | `claude-opus-5-5` | Model for the agent |
| `INTAKE_EFFORT` | `low` | Effort level (`low`, `medium`, `high`) |
| `PORT` | `8787` | Server port |

`npm test` runs the server tests; `npm run typecheck` checks all TypeScript.

## How a turn works

1. The browser (`@ag-ui/client` `HttpAgent`) POSTs the run to `/agent`.
2. The agent replies with text, calls tools such as `get_quote`, and calls
   `render_ui` with A2UI components.
3. The server validates those components against the catalog in strict mode.
   An unknown component, a misspelt property or a dangling child id goes back
   to the agent as a tool error to fix; it never reaches the browser.
4. A valid surface is sent as an AG-UI `ACTIVITY_SNAPSHOT` event of type
   `a2ui-surface`, and `@a2ui/react` renders it.
5. When the customer presses a button, the surface's action (its name and the
   values bound into its context) starts the next run in
   `forwardedProps.a2uiAction`, and the agent sees it as a `<ui_action>` message.

## Layout

| File | Role |
|---|---|
| `server/index.ts` | AG-UI endpoint: request in, event stream out |
| `server/claude.ts` | The Claude agent: prompt, tools, tool loop |
| `server/scripted.ts` | The no-key demo agent |
| `server/a2ui.ts` | Catalog reference for the prompt, surface validation |
| `server/events.ts` | Helpers that emit AG-UI events |
| `server/business.ts`, `server/tools.ts` | The demo company and its tools |
| `web/useIntakeAgent.ts` | Browser side of AG-UI and A2UI |
| `web/App.tsx`, `web/styles.css` | Chat page and theme |

To fit another business, change `business.ts` and `tools.ts`. To change how the
agent's UI looks, change the `--a2ui-*` variables in `web/styles.css`; the
agent does not choose styles.

## Limits of this prototype

- Conversations live in server memory and are lost on restart.
- No authentication or rate limiting on `/agent`.
- Tools return demo data and book nothing real.
- It uses the A2UI basic catalog only. A product would add its own components
  (for example a photo upload or a map) as a custom catalog.
- The A2UI-over-AG-UI wiring is written out by hand to keep it readable. It
  follows the event shapes of the official `@ag-ui/a2ui-middleware`, which
  (with CopilotKit) is the route to take for streaming partial surfaces.
