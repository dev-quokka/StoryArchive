const assert = require("node:assert/strict");
const { test } = require("node:test");
const adapter = require("../extension/local-adapter");
const initialRooms = require("../extension/room-initial");
const sessions = require("../extension/room-session");
const edits = require("../extension/room-edits");
const { run } = require("../extension/room-archive");

const url = "http://127.0.0.1:8000";
const firstId = "00000000-0000-4000-8000-000000000001";
const room = { roomId: firstId, contentId: "story" };
const firstKey = "room:" + firstId;
const analysisKey = "room-analysis:" + firstId;
const empty = { newCharacters: [], newLocations: [], locationUpdates: [] };

function character(name, description = "") {
  return { querySelector: (selector) => ({ textContent: selector === "[data-name]" ? name : description }) };
}
function initialDom(...items) {
  return { dataset: { contentId: "story" }, querySelectorAll: () => items };
}

test("adapter recognises only valid local room URLs and resolves optional insertion points", () => {
  assert.equal(adapter.identify(url + "/index.html?x=1").type, "intro");
  assert.equal(adapter.identify(url + "/").type, "other");
  assert.equal(adapter.identify(url + "/room.html?roomId=" + firstId).type, "other");
  assert.equal(adapter.identify("https://example.test/room.html").type, "other");
  const controls = {};
  const page = adapter.snapshot(url + "/room.html?contentId=story&roomId=" + firstId, {
    body: {}, querySelector: (selector) => selector === "#archive-controls" ? controls : null
  });
  assert.equal(page.type, "room");
  assert.equal(page.controls, controls);
  assert.deepEqual(page.initial, { status: "unavailable" });
});

test("initial adapter distinguishes unavailable, available empty and arbitrary number of characters", () => {
  assert.deepEqual(adapter.readInitial(null, "story"), { status: "unavailable" });
  assert.deepEqual(adapter.readInitial(initialDom(), "story"), { status: "available", characters: [] });
  assert.deepEqual(adapter.readInitial(initialDom(character("서윤", " 원문 "), character("아린")), "story"), {
    status: "available", characters: [{ name: "서윤", description: " 원문 " }, { name: "아린", description: "" }]
  });
  assert.deepEqual(adapter.readInitial(initialDom(character(" ")), "story"), { status: "unavailable" });
});

test("message adapter excludes cancelled, streaming, missing ID and missing completion", () => {
  const node = {
    dataset: { messageId: "m", role: "character", speaker: "서윤", order: "2", state: "complete" },
    querySelector: () => ({ textContent: "도착했다." })
  };
  assert.deepEqual(adapter.readMessage(node, "story").message, {
    id: "m", role: "character", speaker: "서윤", order: 2, text: "도착했다.", contentId: "story"
  });
  for (const state of ["streaming", "cancelled"]) {
    assert.deepEqual(adapter.readMessage({ ...node, dataset: { ...node.dataset, state } }, "story"), { id: "m", state });
  }
  assert.equal(adapter.readMessage({ ...node, dataset: { ...node.dataset, state: undefined } }, "story"), null);
  assert.equal(adapter.readMessage({ ...node, dataset: { ...node.dataset, messageId: "" } }, "story"), null);
});

function setup(records = {}) {
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  const locks = { request: async (name, options, callback) => callback({ name }) };
  const ensure = (initial) => initialRooms.ensure(room, initial, storage, locks);
  return { records, storage, locks, ensure };
}

test("direct entry initializes an empty room; late known-empty remains distinct; legacy records survive", async () => {
  const { records, ensure, storage, locks } = setup();
  await ensure({ status: "unavailable" });
  assert.deepEqual(records[firstKey], { contentId: "story", characters: [], initialStatus: "unavailable" });
  await ensure({ status: "available", characters: [] });
  assert.equal(records[firstKey].initialStatus, "available");
  const legacyRoom = { ...room, roomId: "legacy" };
  records["room:legacy"] = { contentId: "story", characters: [{ name: "서윤", description: "원본" }] };
  const before = structuredClone(records["room:legacy"]);
  await initialRooms.ensure(legacyRoom, { status: "available", characters: [] }, storage, locks);
  assert.deepEqual(records["room:legacy"], before);
  await assert.rejects(initialRooms.ensure({ ...legacyRoom, contentId: "another" },
    { status: "unavailable" }, storage, locks), /다른 콘텐츠/);
});

test("late creator information links to existing edited IDs without changing positions, edits or completed IDs", async () => {
  const { records, ensure } = setup();
  await ensure({ status: "unavailable" });
  records[analysisKey] = {
    contentId: "story", characters: [{ name: "서윤", description: "자동" }], locations: [{ name: "정원" }],
    completed: ["m1"], positions: { "ai:0": { status: "UPDATED", confirmed: { placeId: "ai:0" } } }
  };
  records[edits.key(firstId)] = { contentId: "story", characters: {
    changes: [{ id: "ai:0", name: "윤", description: "사용자 편집", aliases: ["서윤"] }], blocked: []
  } };
  const before = structuredClone(records);
  await ensure({ status: "available", characters: [
    { name: "서윤", description: "크리에이터" }, { name: "아린", description: "기술자" }
  ] });
  const rows = edits.view("characters", records[firstKey], records[analysisKey], records[edits.key(firstId)]);
  assert.deepEqual(rows.map(({ id, name }) => [id, name]), [["base:0", "아린"], ["ai:0", "윤"]]);
  assert.equal(rows[1].description, "사용자 편집");
  assert.equal(rows[1].original.description, "크리에이터");
  assert.deepEqual(records[analysisKey], before[analysisKey]);
  assert.deepEqual(records[edits.key(firstId)], before[edits.key(firstId)]);
});

test("initial information arriving during analysis prevents duplicate registration at commit", async () => {
  const { records, ensure, storage, locks } = setup();
  await ensure({ status: "unavailable" });
  const analysisRoom = room.roomId;
  records["message:" + analysisRoom + ":m"] = {
    id: "m", contentId: "story", role: "user", order: 1, speaker: "사용자", text: "서윤이 왔다."
  };
  const outcome = await run({ ...room, storage, locks, mode: "mock", request: async () => {
    await ensure({ status: "available", characters: [{ name: "서윤", description: "원본" }] });
    return { result: { ...empty, newCharacters: [{ name: "서윤", description: "자동", messageIndex: 0 }] } };
  }});
  assert.equal(outcome.characters, 0);
  assert.equal(records[firstKey].characters[0].description, "원본");
  assert.deepEqual(records[analysisKey].completed, ["m"]);
});

test("room lifecycle mounts once, disconnects on list replacement, switch and exit", () => {
  let page = { ...room, type: "room", source: "local", controls: {}, panelRoot: {}, messages: {} };
  const mounted = [];
  const stopped = [];
  const controller = sessions.create({ read: () => page, mount: (session) => {
    mounted.push(session);
    session.onDispose(() => stopped.push(session));
    return () => {};
  } });
  controller.sync();
  controller.sync();
  assert.equal(mounted.length, 1);
  page = { ...page, messages: {} };
  assert.equal(mounted[0].active(), false);
  controller.sync();
  assert.equal(mounted[0].signal.aborted, true);
  page = { ...page, roomId: "other" };
  controller.sync();
  assert.equal(mounted[1].active(), false);
  assert.equal(mounted[2].active(), true);
  page = { type: "intro" };
  controller.sync();
  assert.equal(stopped.length, 3);
  assert.equal(mounted[2].active(), false);
});

test("in-flight analysis stays attached to its captured room after session switch", async () => {
  const { records, ensure, storage, locks } = setup();
  await ensure({ status: "unavailable" });
  records["room:other"] = { contentId: "story", characters: [] };
  records["message:" + room.roomId + ":m"] = {
    id: "m", contentId: "story", role: "user", order: 1, speaker: "사용자", text: "아린이 왔다."
  };
  let page = { ...room, type: "room", source: "local", controls: {}, panelRoot: {} };
  let observed;
  const controller = sessions.create({ read: () => page, mount: (session) => {
    observed ??= session;
    return () => {};
  } });
  controller.sync();
  const captured = observed;
  await run({ ...captured, storage, locks, mode: "mock", request: async () => {
    page = { ...page, roomId: "other" };
    controller.sync();
    assert.equal(captured.active(), false);
    return { result: { ...empty, newCharacters: [{ name: "아린", description: "기술자", messageIndex: 0 }] } };
  }});
  assert.equal(records[analysisKey].characters[0].name, "아린");
  assert.equal(records["room-analysis:other"], undefined);
});

test("invalidated extension retires the document lifecycle, aborts the room, and never remounts", () => {
  let valid = true;
  let retired = 0;
  let mounts = 0;
  let cleaned = 0;
  let readCount = 0;
  let attached;
  let session;
  let page = { ...room, type: "room", source: "local", controls: {}, panelRoot: {} };
  const apiEvent = {
    addListener(listener) { attached = listener; },
    removeListener() { assert.fail("invalidated extension listener binding was touched"); }
  };
  const controller = sessions.create({
    read() { readCount++; return page; },
    isValid: () => valid,
    onInvalidated: () => { retired++; },
    mount(current) {
      mounts++;
      session = current;
      session.onDispose(() => cleaned++);
      session.subscribe(apiEvent, () => {});
      return () => {};
    }
  });
  controller.sync();
  assert.equal(typeof attached, "function");
  valid = false;
  const afterMount = readCount;
  assert.equal(session.active(), false);
  assert.equal(session.signal.aborted, true);
  page = { ...page, roomId: "other" };
  controller.sync();
  valid = true;
  controller.sync();
  assert.equal(readCount, afterMount);
  assert.equal(mounts, 1);
  assert.equal(cleaned, 1);
  assert.equal(retired, 1);
});

test("normal room changes detach storage listeners and leave the document context usable", () => {
  let page = { ...room, type: "room", source: "local", controls: {}, panelRoot: {} };
  const listeners = new Set();
  const apiEvent = {
    addListener(listener) { listeners.add(listener); },
    removeListener(listener) { assert(listeners.delete(listener)); }
  };
  const controller = sessions.create({
    read: () => page,
    mount(session) {
      session.subscribe(apiEvent, () => {});
      return () => {};
    }
  });
  controller.sync();
  assert.equal(listeners.size, 1);
  page = { ...page, roomId: "another" };
  controller.sync();
  assert.equal(listeners.size, 1);
  controller.stop();
  assert.equal(listeners.size, 0);
  assert.equal(controller.alive(), true);
});
