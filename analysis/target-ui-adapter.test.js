const assert = require("node:assert/strict");
const { test } = require("node:test");
const adapters = require("../extension/adapters");
const target = require("../extension/target-ui-adapter");
const synthetic = require("../extension/synthetic-adapter");
const local = require("../extension/local-adapter");
const sessions = require("../extension/room-session");

const localFixture = "http://127.0.0.1:8000/adapter-fixture.html";
const preview = localFixture + "#room?story=cloud-library&thread=delta&tools=pending&ui=target";
const approved = "https://example.test/approved#chat";
const selector = "#confirmed-chat";

test("target preview has priority only for its exact allowed fixture URL", () => {
  const registry = [target, synthetic, local];
  assert.equal(adapters.select(registry, preview), target);
  assert.equal(adapters.select(registry, localFixture), synthetic);
  assert.equal(adapters.select(registry, preview.replace("&ui=target", "")), synthetic);
  assert.equal(adapters.select(registry, "http://127.0.0.1:8000/index.html"), local);
  assert.equal(adapters.select(registry, approved), undefined);
});

test("configured preview requires the exact route and a document body", () => {
  const adapter = target.create([{ url: approved }]);
  const body = {};
  assert.deepEqual(adapter.snapshot(approved.replace("#chat", "#other"), { body }), { type: "other" });
  assert.deepEqual(adapter.snapshot(approved.replace("/approved", "/approved/other"), { body }), { type: "other" });
  assert.deepEqual(adapter.snapshot(approved, { body: null }), { type: "other" });
  const page = adapter.snapshot(approved, { body });
  assert.equal(page.uiOnly, true);
  assert.equal(page.controls, body);
  assert.equal(page.panelRoot, body);
  assert.equal(page.toolbarBefore, undefined);
  assert.equal(page.messages, undefined);
  assert.equal(adapter.createMessageNavigation(page), undefined);
});

test("an approved URL without a chat selector never queries the document for header elements", () => {
  const adapter = target.create([{ url: approved }]);
  const body = {};
  const doc = { body, querySelectorAll: () => assert.fail("header query") };
  assert.deepEqual(adapter.snapshot(approved, doc), {
    type: "room", source: "target-ui", roomId: approved, contentId: "ui-preview",
    uiOnly: true, floating: true, controls: body, panelRoot: body, chatSurface: undefined
  });
});

test("an optional layout surface keeps docking available without blocking the floating toggle", () => {
  const adapter = target.create([{ url: approved, chatSurface: selector }]);
  const surface = {};
  let surfaces = [surface];
  const doc = { body: {}, querySelectorAll(query) {
    assert.equal(query, selector);
    return surfaces;
  } };
  assert.equal(adapter.snapshot(approved, doc).chatSurface, surface);

  for (const unavailable of [[], [surface, {}]]) {
    surfaces = unavailable;
    const page = adapter.snapshot(approved, doc);
    assert.equal(page.controls, doc.body);
    assert.equal(page.chatSurface, undefined);
  }
});

test("preview ignores header replacement but retires on body replacement or allowlist exit", () => {
  const adapter = target.create([{ url: approved }]);
  const doc = { body: {} };
  let href = approved;
  const mounted = [];
  const controller = sessions.create({ read: () => adapter.snapshot(href, doc), mount(session) {
    mounted.push(session);
    return () => {};
  } });
  controller.sync();
  doc.body.header = {};
  controller.sync();
  assert.equal(mounted.length, 1);
  assert.equal(mounted[0].signal.aborted, false);

  doc.body = {};
  controller.sync();
  assert.equal(mounted.length, 2);
  assert(mounted[0].signal.aborted);
  assert.equal(mounted[1].controls, doc.body);

  href = approved.replace("#chat", "#other");
  controller.sync();
  assert(mounted[1].signal.aborted);
  assert.equal(mounted.length, 2);
});

function castFixture() {
  const characters = [];
  const cast = { querySelectorAll: () => characters.map(({ name, description }) => ({
    querySelector: (tag) => ({ textContent: tag === "h3" ? name : description })
  })) };
  let ready = false;
  const screen = {
    dataset: { fixtureRoute: new URL(preview).hash, fixtureStory: "cloud-library", fixtureThread: "delta" },
    querySelector: () => ready ? cast : null
  };
  return {
    screen, characters, ready: () => { ready = true; },
    read: () => target.snapshot(preview, { body: {}, querySelectorAll: () => [screen] })
  };
}

test("initial registration is gated on the fixture route and both IDs", () => {
  const { screen, read } = castFixture();
  assert.equal(read().uiOnly, false);
  assert.equal(read().roomId, "delta");
  assert.equal(read().contentId, "cloud-library");
  assert.equal(read().floating, true);
  for (const [key, value] of [
    ["fixtureRoute", "#other"], ["fixtureStory", "another-story"], ["fixtureThread", "another-room"]
  ]) {
    const actual = screen.dataset[key];
    screen.dataset[key] = value;
    assert.equal(read().uiOnly, true);
    assert.equal(read().initial, undefined);
    screen.dataset[key] = actual;
  }
});

test("target cards distinguish pending and confirmed empty and preserve original text", () => {
  const { read, ready, characters } = castFixture();
  assert.deepEqual(read().initial, { status: "unavailable" });
  ready();
  assert.deepEqual(read().initial, { status: "available", characters: [] });
  characters.push({ name: " ", description: "incomplete" });
  assert.deepEqual(read().initial, { status: "unavailable" });
  characters[0] = { name: "Hajin", description: "  Original text\nSecond line  " };
  assert.deepEqual(read().initial, { status: "available", characters });
});

test("target initial registration reuses edit links, deduplication and source isolation", async () => {
  const initial = require("../extension/room-initial");
  const edits = require("../extension/room-edits");
  const { read, ready, characters } = castFixture();
  const records = {};
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  const locks = { request: async (name, options, callback) => callback({ name }) };
  const page = read();
  const roomId = adapters.storageRoomId(page);
  const syntheticId = adapters.storageRoomId({ ...page, source: "synthetic" });
  const args = { roomId, contentId: page.contentId, storage, locks };
  const saveInitial = () => initial.ensure(args, read().initial, storage, locks);
  assert.equal((await saveInitial()).initialStatus, "unavailable");
  await edits.save({ ...args, kind: "characters", operation: "add", entry: { name: "Hajin", description: "manual" } });
  const manual = records[edits.key(roomId)].characters.changes[0];
  await edits.save({ ...args, kind: "characters", operation: "edit", entry: {
    id: manual.id, previousName: "Hajin", previousDescription: "manual", name: "Edited", description: "kept manual"
  } });
  const savedEdits = structuredClone(records[edits.key(roomId)]);
  ready();
  characters.push({ name: "Hajin", description: "  creator original  " },
    { name: " hajin ", description: "duplicate" }, { name: "Bora", description: "second character" });

  const archive = await saveInitial();
  assert.equal(archive.initialStatus, "available");
  assert.deepEqual(await saveInitial(), archive);
  assert.deepEqual(records[edits.key(roomId)], savedEdits);
  const view = edits.view("characters", archive, null, savedEdits);
  assert.deepEqual(view.map(({ name }) => name), ["Bora", "Edited"]);
  assert.equal(view[1].id, manual.id);
  assert.equal(view[1].description, "kept manual");
  assert.equal(view[1].original.description, "  creator original  ");
  assert.equal(records["room:" + syntheticId], undefined);
});

test("only the configured intro accepts fromRoom=true and room lists stay outside the connection", () => {
  const intro = localFixture + "#intro-target";
  const fromRoom = localFixture + "?fromRoom=true#intro-target";
  for (const url of [intro, fromRoom]) {
    assert.equal(target.supports(url), true);
    assert.deepEqual(target.snapshot(url, { body: {} }), { type: "intro" });
  }
  for (const url of [localFixture + "#rooms", localFixture + "?fromRoom=false#intro-target",
    localFixture + "?fromRoom=true&other=1#intro-target", preview + "&extra=1"]) {
    assert.equal(target.supports(url), false);
  }
});

test("intro cards cross documents only for the verified content and room pair", () => {
  const intro = localFixture + "?fromRoom=true#intro-target";
  const records = new Map();
  const sessionStorage = {
    setItem: (key, value) => records.set(key, value),
    getItem: (key) => records.get(key),
    removeItem: (key) => records.delete(key)
  };
  const { screen, characters } = castFixture();
  const card = { name: "Intro character", description: " Original from intro " };
  const introScreen = { dataset: { fixtureRoute: "#intro-target", fixtureStory: "unconfirmed" },
    querySelector: () => ({ querySelectorAll: () => [{
      querySelector: (tag) => ({ textContent: tag === "h3" ? card.name : card.description })
    }] }) };
  const introDoc = { querySelector: () => introScreen, defaultView: { sessionStorage } };
  const readRoom = () => target.snapshot(preview, {
    body: {}, querySelectorAll: () => [screen], defaultView: { sessionStorage }
  });

  assert.equal(target.stageIntro(intro, introDoc, preview), false);
  assert.equal(records.size, 0);
  introScreen.dataset.fixtureStory = "cloud-library";
  assert.equal(target.stageIntro(intro, introDoc, preview.replace("delta", "other")), false);
  assert.equal(records.size, 0);
  assert.equal(target.stageIntro(intro, introDoc, preview), true);

  screen.dataset.fixtureThread = "other";
  assert.equal(readRoom().uiOnly, true);
  assert.equal(readRoom().initial, undefined);
  screen.dataset.fixtureThread = "delta";
  assert.deepEqual(characters, []);
  assert.deepEqual(readRoom().initial, { status: "available", characters: [card] });
  assert.equal(readRoom().contentId, "cloud-library");
  assert.equal(readRoom().roomId, "delta");
});

test("Target queue keeps the first order boundary across sessions and deduplicates completed messages", async () => {
  const assert = require("node:assert/strict");
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  const records = { "room:fixture": { contentId: "story" } };
  const storage = {
    async get(key) { return key == null ? { ...records } : { [key]: records[key] }; },
    async set(patch) { Object.assign(records, patch); }
  };
  const messages = runInNewContext(readFileSync(require.resolve("../extension/messages"), "utf8") + "\nStoryMessages", {
    document: { createElement: () => ({ append() {}, setAttribute() {}, replaceChildren() {} }) },
    chrome: { storage: { local: storage } },
    navigator: { locks: { request: async (_, callback) => callback() } },
    console: { info() {}, error: assert.fail }
  });

  async function activate(activationOrder) {
    let emit;
    await messages.watchMessages({
      messages: {}, storageRoomId: "fixture", contentId: "story", mockOnly: true, activationOrder,
      active: () => true, onDispose() {}, subscribe() {}
    }, (_, contentId, consume) => {
      emit = (order, state = "complete", role = "character") => {
        const id = "m" + order;
        consume({ id, state, message: state === "complete"
          ? { id, order, contentId, role, speaker: "Fixture", text: "Fictional" } : undefined }, {});
      };
      return () => {};
    });
    return emit;
  }

  const emit = await activate(3);
  emit(3);
  emit(4, "complete", "user");
  emit(5, "streaming");
  emit(6, "cancelled");
  emit(1);
  await new Promise(setImmediate);
  assert.deepEqual(Object.keys(records).filter((key) => key.startsWith("message:")), ["message:fixture:m4"]);
  emit(5);
  emit(5);
  await new Promise(setImmediate);
  const afterReload = await activate(10);
  afterReload(2);
  afterReload(4);
  afterReload(7);
  await new Promise(setImmediate);
  assert.equal(records["message-start:fixture"], 3);
  assert.deepEqual(Object.keys(records).filter((key) => key.startsWith("message:")),
    ["message:fixture:m4", "message:fixture:m5", "message:fixture:m7"]);
});

async function mountAnalysis(mode, request) {
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  const archive = require("../extension/room-archive");
  const roomId = "target-fixture";
  const contentId = "story";
  const records = { ["room:" + roomId]: { contentId, characters: [] } };
  const fields = new Map(["#analyze-room", "#room-analysis-counts", "#room-analysis-status"].map((id) =>
    [id, { textContent: "", setAttribute() {}, addEventListener(type, listener) { this[type] = listener; } }]));
  let changed;
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) {
      Object.assign(records, structuredClone(patch));
      changed(patch, "local");
    }
  };
  const ui = runInNewContext(readFileSync(require.resolve("../extension/room-analysis-ui"), "utf8") + "\nStoryRoomAnalysisUI", {
    chrome: { storage: { local: storage, onChanged: {} } },
    navigator: { locks: { request: async (name, options, callback) => callback({ name }) } },
    StoryRoomArchive: archive, StoryAnalysisClient: { catalog: async () => ({ mode }), request },
    setTimeout, clearTimeout
  });
  const add = async (id, text, destination = roomId) => { await storage.set({
      ["message:" + destination + ":" + id]: { id, contentId, role: "user", speaker: "Fixture", text, order: 1 }
    });
    await new Promise(setImmediate);
  };
  const session = { storageRoomId: roomId, contentId, mockOnly: true,
    active: () => true, contextAlive: () => true, onDispose() {}, subscribe: (_, callback) => { changed = callback; } };
  await ui.initialize(session, { querySelector: (id) => fields.get(id) });
  return { add, button: fields.get("#analyze-room"), status: fields.get("#room-analysis-status"),
    counts: fields.get("#room-analysis-counts"), records, key: "room-analysis:" + roomId };
}

test("Target analysis remains disabled when the catalog advertises a live model", async () => {
  const { add, button, status } = await mountAnalysis("openai", () => assert.fail("unexpected request"));
  await add("one", "pending");
  assert.equal(button.textContent, "도감 업데이트 (1)");
  assert.equal(button.disabled, true);
  assert.equal(button.click, undefined);
  assert.match(status.textContent, /모의 분석만/);
});

test("Target Mock uses the existing commit pipeline and preserves pending data on failure and during requests", async () => {
  const { analyze } = require("./analyze");
  const { roomFixture } = require("./room-input");
  let attempts = 0;
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const { add, button, counts, records, key } = await mountAnalysis("mock", async ({ mode, input }) => {
    assert.equal(mode, "mock");
    attempts++;
    assert.deepEqual(input.messages.map(({ text }) => text), ["인물: 이안 | 등대지기\n장소: 별빛 관측소 | 등대\n위치: 이안 | 별빛 관측소"]);
    if (attempts === 1) throw new Error("Stub failure");
    entered.resolve();
    await finish.promise;
    return analyze(roomFixture(input), { mode }, () => assert.fail("external request"));
  });
  await add("other", "unrelated", "another-room");
  assert.equal(button.disabled, true);
  await add("first", "인물: 이안 | 등대지기\n장소: 별빛 관측소 | 등대\n위치: 이안 | 별빛 관측소");
  await button.click();
  await new Promise(setImmediate);
  assert.deepEqual(records[key].completed, []);
  assert.deepEqual(records[key].characters, []);
  assert.equal(button.disabled, false);
  const retry = button.click();
  try {
    await entered.promise;
    await add("next", "다음 메시지");
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, "도감 업데이트 (1)");
    assert.match(counts.textContent, /분석 중 1/);
    await button.click();
    assert.equal(attempts, 2);
  } finally {
    finish.resolve();
    await retry;
  }
  await new Promise(setImmediate);
  assert.deepEqual(records[key].completed, ["first"]);
  assert.equal(records[key].characters[0].name, "이안");
  assert.equal(records[key].locations[0].name, "별빛 관측소");
  assert.equal(records[key].positions["ai:0"].status, "UPDATED");
  assert.equal(button.textContent, "도감 업데이트 (1)");
  assert.equal(button.disabled, false);
});
