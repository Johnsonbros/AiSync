import assert from "node:assert/strict";
import { test } from "node:test";
import { EventType, type BaseEvent } from "@ag-ui/core";
import { SurfaceStore } from "./a2ui.js";
import { A2UI_ACTIVITY_TYPE, A2UI_OPERATIONS_KEY } from "./events.js";
import { scriptedAgent } from "./scripted.js";
import { getThread, type UserTurn } from "./thread.js";
import { openSlots } from "./tools.js";

const text = (id: string, value: string) => ({ id, component: "Text", text: value });

test("a valid surface is accepted and becomes a createSurface message", () => {
  const result = new SurfaceStore().create({
    components: [{ id: "root", component: "Column", children: ["a"] }, text("a", "hello")],
  });
  assert.ok(result.ok);
  assert.equal(result.surfaceId, "ui-1");
  assert.equal((result.messages[0] as any).createSurface.surfaceId, "ui-1");
});

test("invalid surfaces are rejected with errors the agent can act on", () => {
  const store = new SurfaceStore();
  const unknownType = store.create({ components: [{ id: "root", component: "Carousel" }] });
  assert.equal(unknownType.ok, false);

  const badProp = store.create({ components: [{ id: "root", component: "Text", text: "x", colour: "red" }] });
  assert.equal(badProp.ok, false);

  const missingChild = store.create({ components: [{ id: "root", component: "Column", children: ["ghost"] }] });
  assert.equal(missingChild.ok, false);

  const noRoot = store.create({ components: [text("a", "x")] });
  assert.equal(noRoot.ok, false);

  // A rejected attempt must not use up a surface id.
  const ok = store.create({ components: [text("root", "x")] });
  assert.ok(ok.ok);
  assert.equal(ok.surfaceId, "ui-1");
});

async function run(threadId: string, turn: UserTurn) {
  const events: BaseEvent[] = [];
  await scriptedAgent({
    thread: getThread(threadId),
    turn,
    emit: (e) => events.push(e),
    signal: new AbortController().signal,
  });
  const surfaces = events
    .filter((e: any) => e.type === EventType.ACTIVITY_SNAPSHOT && e.activityType === A2UI_ACTIVITY_TYPE)
    .map((e: any) => e.content[A2UI_OPERATIONS_KEY][0].createSurface);
  const toolCalls = events.filter((e) => e.type === EventType.TOOL_CALL_START).map((e: any) => e.toolCallName);
  const said = events.filter((e) => e.type === EventType.TEXT_MESSAGE_CONTENT).map((e: any) => e.delta).join("");
  return { surfaces, toolCalls, said };
}

const details = { name: "Pat Lee", phone: "555-010-2000", address: "1 Main St", zip: "02169", service: ["leak_repair"], issue: "drip", emergency: false };

test("scripted flow: form, quote with slots, then a confirmed booking", async () => {
  const first = await run("flow", { kind: "text", text: "hi" });
  assert.equal(first.surfaces.length, 1);

  const second = await run("flow", { kind: "action", name: "submit_details", surfaceId: "ui-1", context: details });
  assert.deepEqual(second.toolCalls, ["check_service_area", "get_quote", "get_availability"]);
  assert.equal(second.surfaces[0].dataModel.quote.low, 189);

  const slot = openSlots()[1];
  const third = await run("flow", { kind: "action", name: "book_slot", surfaceId: "ui-2", context: { slot: [slot.id] } });
  assert.deepEqual(third.toolCalls, ["book_appointment"]);
  assert.equal(third.surfaces[0].dataModel.when, slot.label);
  assert.equal(getThread("flow").bookings.length, 1);
});

test("scripted flow: an out-of-area ZIP ends without a quote", async () => {
  await run("far", { kind: "text", text: "hi" });
  const result = await run("far", { kind: "action", name: "submit_details", surfaceId: "ui-1", context: { ...details, zip: "90210" } });
  assert.deepEqual(result.toolCalls, ["check_service_area"]);
  assert.equal(result.surfaces.length, 0);
  assert.match(result.said, /outside our service area/);
});

test("scripted flow: a malformed ZIP re-shows the form", async () => {
  await run("bad", { kind: "text", text: "hi" });
  const result = await run("bad", { kind: "action", name: "submit_details", surfaceId: "ui-1", context: { ...details, zip: "abc" } });
  assert.equal(result.surfaces.length, 1);
});
