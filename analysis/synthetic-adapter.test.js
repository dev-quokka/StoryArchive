const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const adapters = require("../extension/adapters");
const synthetic = require("../extension/synthetic-adapter");
const local = require("../extension/local-adapter");
const sessions = require("../extension/room-session");
const initial = require("../extension/room-initial");
const edits = require("../extension/room-edits");

const base = "http://127.0.0.1:8000/adapter-fixture.html";
const story = "cloud-library";
const routeFor = (roomId) => "#room?story=" + story + "&thread=" + roomId;
const unavailable = { status: "unavailable" };

function room(roomId) {
  return { fixtureRoute: routeFor(roomId), fixtureScreen: "room", fixtureStory: story, fixtureThread: roomId };
}

function fixture(dataset) {
  const controls = { children: [] };
  const model = { parentElement: controls };
  const menu = { parentElement: controls };
  controls.children.push(model, menu);
  const header = { models: [model], menus: [menu], querySelectorAll(selector) {
    return selector === 'button[aria-label="Open chat menu"]' ? this.menus : this.models;
  } };
  const screen = {
    dataset, cast: null,
    querySelector(selector) {
      if (selector === "header") return header;
      if (selector === '[data-fixture-cast="ready"]') return this.cast;
    }
  };
  const panelRoot = {};
  const doc = { querySelector: (selector) => selector === "#synthetic-archive-root" ? panelRoot : screen };
  return { screen, controls, header, model, menu, doc, read: (route = dataset.fixtureRoute) => synthetic.snapshot(base + route, doc) };
}

function cast(...entries) {
  return { querySelectorAll: () => entries.map(({ name, description }) => ({
    querySelector: (tag) => tag === "h3" ? { textContent: name }
      : description === undefined ? null : { textContent: description }
  })) };
}

test("the specific fixture adapter wins over the local origin match and classifies each screen", () => {
  assert.equal(adapters.select([synthetic, local], base + "#intro"), synthetic);
  assert.equal(adapters.select([synthetic, local], "http://127.0.0.1:8000/index.html"), local);
  assert(!synthetic.supports("https://example.test/adapter-fixture.html"));
  assert.deepEqual(fixture({ fixtureRoute: "#intro", fixtureScreen: "intro", fixtureStory: story }).read(""),
    { type: "intro", source: "synthetic", contentId: story });
  assert.deepEqual(fixture({ fixtureRoute: "#other", fixtureScreen: "other" }).read(), { type: "other" });

  const { read, controls, menu, doc } = fixture(room("alpha"));
  const page = read();
  assert.deepEqual(page, { type: "room", source: "synthetic", contentId: story, roomId: "alpha",
    controls, toolbarBefore: menu, panelRoot: doc.querySelector("#synthetic-archive-root"), chatSurface: doc.querySelector(), initial: unavailable });
  assert.equal(adapters.storageRoomId(page), adapters.storageRoomId(fixture(room("alpha")).read()));
  assert.notEqual(adapters.storageRoomId(page), adapters.storageRoomId(fixture(room("beta")).read()));
});

test("stale screen, missing ID and whitespace ID do not initialize a room", () => {
  const { screen, read } = fixture(room("alpha"));
  assert.deepEqual(read(routeFor("beta")), { type: "other" });
  delete screen.dataset.fixtureThread;
  assert.deepEqual(read(), { type: "other" });
  screen.dataset.fixtureThread = "alpha";
  screen.dataset.fixtureStory = " ";
  assert.deepEqual(read(), { type: "other" });
  screen.dataset.fixtureStory = story;
  assert.equal(read().roomId, "alpha");
});

test("cast readiness distinguishes pending, confirmed empty and incomplete rows", () => {
  const { screen, read } = fixture(room("alpha"));
  assert.deepEqual(read().initial, unavailable);
  screen.cast = cast();
  assert.deepEqual(read().initial, { status: "available", characters: [] });
  screen.cast = cast({ name: "Hajin" });
  assert.deepEqual(read().initial, unavailable);
  const character = { name: "Hajin", description: "  Original text\nSecond line  " };
  screen.cast = cast(character, { name: "Bora", description: "" });
  assert.deepEqual(read().initial, { status: "available",
    characters: [character, { name: "Bora", description: "" }] });
});

test("late cast data updates the same session; room changes and exits retire prior work", async () => {
  let current = fixture(room("alpha"));
  const mounted = [];
  const disposed = [];
  const updates = [];
  const controller = sessions.create({
    read: () => current.read(),
    mount(session) {
      mounted.push(session);
      session.onDispose(() => disposed.push(session.roomId));
      return (data) => updates.push(data);
    }
  });

  controller.sync();
  const first = mounted[0];
  const delayed = Promise.resolve().then(() => first.active());
  current.screen.cast = cast({ name: "Hajin", description: "original" });
  controller.sync();
  assert.equal(mounted.length, 1);
  assert.deepEqual(updates.map(({ status }) => status), ["unavailable", "available"]);
  current = fixture(room("beta"));
  controller.sync();
  assert.equal(await delayed, false);
  assert.equal(first.signal.aborted, true);
  assert.equal(mounted[1].active(), true);
  current = fixture({ fixtureRoute: "#other", fixtureScreen: "other" });
  controller.sync();
  assert.deepEqual(disposed, ["alpha", "beta"]);
  assert.equal(mounted[1].active(), false);
});

test("toolbar placement waits for a unique, ordered pair of buttons in the same parent", () => {
  const { read, header, controls, model, menu } = fixture(room("alpha"));
  assert.equal(read().toolbarBefore, menu);
  header.menus = [];
  assert.equal(read().controls, null);
  header.menus = [menu, {}];
  assert.equal(read().controls, null);
  header.menus = [menu];
  menu.parentElement = {};
  assert.equal(read().controls, null);
  menu.parentElement = controls;
  controls.children = [menu, model];
  assert.equal(read().controls, null);
  controls.children = [model, menu];
  assert.equal(read().toolbarBefore, menu);
});

test("replacing the menu button retires the old session even if the flex parent is reused", () => {
  const { read, header, controls, model } = fixture(room("alpha"));
  const mounted = [];
  const controller = sessions.create({ read, mount(session) {
    mounted.push(session);
    return () => {};
  } });
  controller.sync();
  const replacement = { parentElement: controls };
  controls.children = [model, replacement];
  header.menus = [replacement];
  controller.sync();
  controller.sync();
  assert.equal(mounted.length, 2);
  assert.equal(mounted[0].signal.aborted, true);
  assert.equal(mounted[1].toolbarBefore, replacement);
  header.menus = [];
  controller.sync();
  assert.equal(mounted[1].signal.aborted, true);
  assert.equal(mounted.length, 2);
});

test("the fixture page watcher releases its observer and navigation listeners", () => {
  const listeners = new Map();
  const microtasks = [];
  const doc = {};
  let observer;
  const script = readFileSync(require.resolve("../extension/synthetic-adapter"), "utf8");
  const adapter = runInNewContext(script + "\nStorySyntheticAdapter", {
    StoryAdapters: adapters,
    document: doc, queueMicrotask: (callback) => microtasks.push(callback),
    MutationObserver: class {
      constructor(callback) { observer = this; this.callback = callback; }
      observe(target, options) { assert.equal(target, doc); this.attributes = options.attributeFilter; }
      disconnect() { this.disconnected = true; }
    },
    window: { addEventListener: (type, callback) => listeners.set(type, callback),
      removeEventListener: (type, callback) => {
        assert.equal(listeners.get(type), callback);
        listeners.delete(type);
      } }
  });
  let calls = 0;
  const stop = adapter.watchPage(() => calls++);
  assert(observer.attributes.includes("data-fixture-thread"));
  assert(observer.attributes.includes("data-fixture-cast"));
  listeners.get("hashchange")();
  listeners.get("pageshow")();
  observer.callback();
  assert.equal(calls, 3);
  stop();
  for (const callback of microtasks) callback();
  assert(observer.disconnected);
  assert.equal(listeners.size, 0);
  assert.equal(calls, 3);
});

test("late cast preserves room edits and original text across reentry without touching legacy local data", async () => {
  const uuid = "00000000-0000-4000-8000-000000000001";
  const original = { contentId: story, characters: [{ name: "Legacy", description: "preserved" }] };
  const records = { ["room:" + uuid]: structuredClone(original) };
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  const locks = { request: async (name, options, callback) => callback({ name }) };
  const ensure = (page) => initial.ensure(
    { roomId: adapters.storageRoomId(page), contentId: page.contentId }, page.initial, storage, locks
  );
  const first = fixture(room(uuid));
  const id = adapters.storageRoomId(first.read());
  assert.equal((await ensure(first.read())).initialStatus, "unavailable");
  const edit = (operation, entry) => edits.save({
    roomId: id, contentId: story, kind: "characters", operation, entry, storage, locks
  });
  await edit("add", { name: "Hajin", description: "manual" });
  const { id: memberId } = records[edits.key(id)].characters.changes[0];
  await edit("edit", { id: memberId, previousName: "Hajin", previousDescription: "manual",
    name: "Edited name", description: "edited description" });

  first.screen.cast = cast({ name: "Hajin", description: "  creator original  " });
  const withCast = await ensure(first.read());
  assert.equal(withCast.initialStatus, "available");
  const second = fixture(room("beta"));
  second.screen.cast = cast();
  assert.deepEqual(await ensure(second.read()),
    { contentId: story, characters: [], creatorLinks: [], initialStatus: "available" });
  assert(!records[edits.key(adapters.storageRoomId(second.read()))]);

  const reentry = await ensure(fixture(room(uuid)).read());
  assert.deepEqual(reentry, withCast);
  const [entry] = edits.view("characters", reentry, null, records[edits.key(id)]);
  assert.equal(entry.id, memberId);
  assert.equal(entry.name, "Edited name");
  assert.equal(entry.description, "edited description");
  assert.equal(entry.original.name, "Hajin");
  assert.equal(entry.original.description, "  creator original  ");

  const localPage = local.snapshot("http://127.0.0.1:8000/room.html?contentId=" + story + "&roomId=" + uuid,
    { querySelector: () => null });
  assert.equal(adapters.storageRoomId(localPage), uuid);
  assert.deepEqual(await ensure(localPage), original);
});
