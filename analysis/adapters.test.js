
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const adapters = require("../extension/adapters");
const local = require("../extension/local-adapter");
const initial = require("../extension/room-initial");
const edits = require("../extension/room-edits");
const archive = require("../extension/room-archive");
const reference = require("../extension/message-reference");

const roomId = "00000000-0000-4000-8000-000000000001";
const contentId = "story";
const localPage = { source: "local", roomId, contentId };
const stubPage = { ...localPage, source: "stub" };
const origin = "http://127.0.0.1:8000";
const stubOrigin = "http://127.0.0.1:8001";
const stub = { supports: (href) => new URL(href).origin === stubOrigin };
const contentScript = readFileSync(require.resolve("../extension/content"), "utf8");
const messageScript = readFileSync(require.resolve("../extension/messages"), "utf8");

test("selects an adapter by environment even before entering a room", () => {
  assert.equal(adapters.select([local, stub], origin + "/other"), local);
  assert.equal(adapters.select([local, stub], stubOrigin + "/other"), stub);
  assert.equal(adapters.select([local, stub], "https://unsupported.test/room.html"), undefined);
});

test("unsupported content script exits before initializing observers, sessions or storage", () => {
  // Only the adapter and location globals exist in this context.
  assert.doesNotThrow(() => runInNewContext(contentScript, {
    StoryArchiveRoom: require("../extension/archive-room"), location: { href: "https://unsupported.test/" }
  }));
});

test("final archive identifies rooms by URL only with a fixed namespace", () => {
  const { identify, supports } = require("../extension/archive-room");
  assert.equal(supports("https://zeta-ai.io/ko"), true);
  assert.equal(identify("https://zeta-ai.io/ko"), undefined);
  assert.equal(supports(origin + "/index.html"), true);
  const first = identify(origin + "/room.html?roomId=" + roomId + "&contentId=ignored");
  assert.deepEqual(first, identify(origin + "/room.html?roomId=" + roomId + "&contentId=changed"));
  const target = identify("https://zeta-ai.io/ko/rooms/" + roomId + "?fromRoom=true");
  assert.equal(first.contentId, target.contentId);
  assert.notEqual(adapters.storageRoomId(first), adapters.storageRoomId(target));
  assert.equal(identify(origin + "/room.html?roomId=" + roomId + "&roomId=" + roomId), undefined);
  assert.equal(identify("https://zeta-ai.io/ko/rooms/invalid"), undefined);
  assert.equal(identify(origin + "/index.html?roomId=" + roomId), undefined);
});

test("the exact evaluation page uses storage isolated from local and zeta rooms", () => {
  const { identify, supports } = require("../extension/archive-room");
  const url = "https://storyarchive.onrender.com/extension-demo";
  const page = identify(url);
  assert.equal(supports(url), true);
  assert.equal(page.evaluation, true);
  assert.deepEqual(identify(url + "?source=test#story"), page);
  for (const other of ["https://storyarchive.onrender.com/", url + "/other", url + "-copy",
    "https://another.example/extension-demo"]) {
    assert.equal(supports(other), false);
    assert.equal(identify(other), undefined);
  }
  const ids = [
    page,
    identify(origin + "/room.html?roomId=" + roomId),
    identify("https://zeta-ai.io/ko/rooms/" + roomId)
  ].map(adapters.storageRoomId);
  assert.equal(new Set(ids).size, 3);
});

test("room namespaces preserve local UUIDs and encode tuple boundaries without colons", () => {
  assert.equal(adapters.storageRoomId(localPage), roomId);
  assert.notEqual(adapters.storageRoomId(localPage), adapters.storageRoomId(stubPage));
  const fixtures = [
    { source: "x:y", contentId: "z", roomId: "a" },
    { source: "x", contentId: "y:z", roomId: "a" },
    { source: "x", contentId: "y", roomId: "z:a" },
    { source: "x", contentId: "y", roomId: "z%3Aa" }
  ];
  const keys = fixtures.map(adapters.storageRoomId);
  assert.equal(new Set(keys).size, fixtures.length);
  for (const [index, key] of keys.entries()) {
    assert.match(key, /^~[^:]+$/);
    const { source, contentId, roomId } = fixtures[index];
    assert.deepEqual(JSON.parse(decodeURIComponent(key.slice(1))), [source, contentId, roomId]);
  }
});

function setup(records) {
  const held = new Set();
  const locks = {
    async request(name, options, callback = options) {
      if (held.has(name)) {
        assert(options.ifAvailable, "write locks in different environments must not collide");
        return callback(null);
      }
      held.add(name);
      try { return await callback({ name }); } finally { held.delete(name); }
    }
  };
  const storage = {
    async get(keys) {
      if (keys == null) return structuredClone(records);
      return structuredClone(Object.fromEntries([keys].flat()
        .filter((key) => Object.hasOwn(records, key)).map((key) => [key, records[key]])));
    },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  function createRoom(page) {
    const id = adapters.storageRoomId(page);
    const keys = { room: "room:" + id, analysis: "room-analysis:" + id,
      edit: edits.key(id), message: "message:" + id + ":m:1" };
    const args = { roomId: id, contentId, storage, locks };
    const session = { ...page, storageRoomId: id, messages: {}, active: () => true,
      onDispose() {}, subscribe() {} };
    return {
      keys,
      initialize: (name) => initial.ensure(args, { status: "available",
        characters: [{ name, description: "creator" }] }, storage, locks),
      edit: (name) => edits.save({ ...args, kind: "characters", operation: "add", entry: { name } }),
      run: (request) => archive.run({ ...args, mode: "mock", request }),
      async capture(text) {
        const messages = runInNewContext(messageScript + "\nStoryMessages", {
          console: { info() {}, error: (error) => assert.fail(error) },
          document: { createElement: () => ({ append() {}, setAttribute() {}, replaceChildren() {} }) },
          chrome: { storage: { local: storage } }, navigator: { locks }
        });
        await messages.watchMessages(session, (node, content, consume) => {
          assert.equal(content, contentId);
          consume({ id: "m:1", state: "complete", message: {
            id: "m:1", contentId, order: 1, role: "user", speaker: "User", text
          } }, {});
          return () => {};
        });
        await new Promise(setImmediate);
      },
      async preview() {
        let result;
        const source = reference.create({ session, storage, showPreview: (_, value) => { result = value; } });
        await source.open("m:1");
        return result;
      }
    };
  }
  return { createRoom, locks };
}

test("identical raw IDs isolate stored messages, previews, edits, positions and timelines", async () => {
  const localArchive = { contentId, characters: [{ name: "Legacy", description: "original" }],
    initialStatus: "available" };
  const records = { ["room:" + roomId]: structuredClone(localArchive) };
  const { createRoom, locks } = setup(records);
  const first = createRoom(localPage);
  const second = createRoom(stubPage);
  await first.initialize("Ignored");
  await second.initialize("Stub");
  assert.deepEqual(records[first.keys.room], localArchive);
  assert.equal(records[second.keys.room].characters[0].name, "Stub");

  await Promise.all([first.capture("local text"), second.capture("stub text")]);
  assert.equal(records[first.keys.message].text, "local text");
  assert.equal(records[second.keys.message].text, "stub text");
  assert.equal((await first.preview()).text, "local text");
  assert.equal((await second.preview()).text, "stub text");

  await locks.request(edits.lockName(roomId), {}, () => second.edit("Stub manual"));
  await first.edit("Local manual");
  assert.equal(Object.values(records[first.keys.edit].characters.changes)[0].name, "Local manual");
  assert.equal(Object.values(records[second.keys.edit].characters.changes)[0].name, "Stub manual");

  const request = (name, expectedText) => async ({ input }) => {
    assert.deepEqual(input.messages.map(({ text }) => text), [expectedText]);
    return { result: { newCharacters: [{ name, description: "new", messageIndex: 0 }],
      newLocations: [{ name: name + " garden", description: "flowers", messageIndex: 0 }],
      locationUpdates: [{ characterName: name, locationName: name + " garden", status: "UPDATED", messageIndex: 0 }] } };
  };
  const firstRun = first.run(async (body) => {
    assert.equal((await first.run(() => assert.fail("duplicate request"))).status, "busy");
    assert.equal((await second.run(request("Stub new", "stub text"))).status, "done");
    return request("Local new", "local text")(body);
  });
  assert.equal((await firstRun).status, "done");
  assert.equal((await createRoom(localPage).run(() => assert.fail("legacy message repeated"))).status, "empty");
  assert.equal((await createRoom(stubPage).run(() => assert.fail("stub message repeated"))).status, "empty");
  for (const [room, name] of [[first, "Local new"], [second, "Stub new"]]) {
    const stored = records[room.keys.analysis];
    assert.deepEqual(stored.completed, ["m:1"]);
    assert.equal(stored.characters[0].name, name);
    assert.equal(stored.locations[0].name, name + " garden");
    assert.equal(stored.positions["ai:0"].status, "UPDATED");
    assert.deepEqual(stored.timeline.map(({ messageId }) => messageId), ["m:1", "m:1"]);
    assert.equal(stored.timeline[0].subject.name, name);
  }
  assert.notEqual(records[first.keys.analysis].timeline[0].id, records[second.keys.analysis].timeline[0].id);
});

