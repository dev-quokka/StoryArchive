const assert = require("node:assert/strict");
const { test } = require("node:test");
const { run, runDirect } = require("../extension/room-archive");
const edits = require("../extension/room-edits");
const { roomFixture } = require("./room-input");
const { analyze, config } = require("./analyze");

const roomId = "room-a";
const contentId = "story-one";
const key = "room-analysis:" + roomId;
const empty = { newCharacters: [], newLocations: [], locationUpdates: [] };
const sample = { name: "연우", description: "시계 수리공" };
const place = { name: "흰돌 정원", description: "샘물이 흐르는 정원" };

function setup() {
  const archive = { contentId, characters: [{ name: "서윤", description: "원본 설명" }] };
  const records = { ["room:" + roomId]: archive, "room:other": archive };
  const active = new Set();
  const locks = {
    async request(name, options, callback) {
      if (name.startsWith("story-archive:analysis:")) assert.equal(options.ifAvailable, true);
      if (active.has(name)) return callback(null);
      active.add(name);
      try { return await callback({ name }); } finally { active.delete(name); }
    }
  };
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  function message(id, text, order = 1, room = roomId, role = "user") {
    records["message:" + room + ":" + id] = { id, contentId, order, text, role, speaker: "사용자" };
  }
  const request = async ({ input }) => analyze(roomFixture(input), config({}));
  const start = (overrides = {}) => run({ roomId, contentId, mode: "mock", storage, locks, request, ...overrides });
  return { records, storage, locks, message, start };
}

test("manual positions and direct analysis share the timeline without consuming collected messages", async () => {
  const { records, storage, locks, message } = setup();
  const archive = records["room:" + roomId];
  archive.characters = [];
  message("collected", "인물: 미등록 | 이 내용은 전송하면 안 됨");
  const save = (kind, operation, entry) => edits.save({
    roomId, contentId, storage, locks, kind, operation, entry, recordTimeline: true
  });
  await save("locations", "add", { name: "시장" });
  const market = records[edits.key(roomId)].locations.changes[0].id;
  await save("characters", "add", { name: "연우", placeId: market });
  await assert.rejects(save("characters", "add", { name: " 연우 " }), /같은 이름/);
  assert.deepEqual(records[key].timeline.map(({ type }) => type), ["location_added", "character_added"]);
  const text = "인물: 미루 | 여행자\n장소: 등대 | 바닷가 등대\n위치: 연우 | 등대";
  const input = { roomId, contentId, storage, locks, id: "typed-only", text };
  const before = structuredClone(records);
  await assert.rejects(runDirect({ ...input, request: async () => { throw new Error("offline"); } }), /offline/);
  assert.deepEqual(records, before);
  await runDirect({ ...input, request: async (payload) => {
    assert.deepEqual(payload.messages.map(({ text }) => text), [text]);
    return analyze(roomFixture(payload), config({}));
  } });
  assert.deepEqual(records[key].characters.map(({ name }) => name), ["미루"]);
  assert.deepEqual(records[key].completed, ["typed-only"]);
  assert.deepEqual(records[key].timeline.map(({ type }) => type),
    ["location_added", "character_added", "character_added", "location_added", "character_moved"]);
  const moved = records[key].timeline.at(-1);
  assert.equal(moved.from.name, "시장");
  assert.equal(moved.to.name, "등대");
  await runDirect({ ...input, request: () => assert.fail("already committed") });
  const person = records[edits.key(roomId)].characters.changes[0];
  await save("characters", "edit", {
    ...person, previousName: person.name, previousDescription: person.description, placeId: market
  });
  assert.equal(records[key].timeline.at(-1).to.name, "시장");
  assert.equal(records[key].positions[person.id].confirmed.placeId, market);
  assert.equal(records["room-analysis:other"], undefined);
});

for (const example of [
  { text: "인물: 연우 | 시계 수리공", characters: [sample], locations: [] },
  { text: "장소: 흰돌 정원 | 샘물이 흐르는 정원", characters: [], locations: [place] },
  { text: "장소: 흰돌 정원 | 샘물이 흐르는 정원\n인물: 연우 | 시계 수리공", characters: [sample], locations: [place] }
]) {
  test("room integration · " + example.text.replace("\n", " / "), async () => {
    const { records, message, start } = setup();
    message("one", example.text);
    assert.equal((await start()).status, "done");
    assert.deepEqual(records[key].characters, example.characters);
    assert.deepEqual(records[key].locations, example.locations);
    assert.deepEqual(records[key].completed, ["one"]);
  });
}

test("existing and first descriptions survive duplicates and reload", async () => {
  const { records, message, start } = setup();
  message("one", "인물: 연우 | 시계 수리공\n장소: 흰돌 정원 | 샘물이 흐르는 정원");
  await start();
  message("two", "인물: 서윤 | 새 설명\n인물: 연우 | 변경\n장소: 흰돌 정원 | 변경", 2);
  await start();
  assert.equal(records["room:" + roomId].characters[0].description, "원본 설명");
  assert.deepEqual(records[key].characters, [sample]);
  assert.deepEqual(records[key].locations, [place]);
  assert.deepEqual(records[key].completed, ["one", "two"]);
  assert.equal((await start({ request: () => assert.fail("repeat") })).status, "empty");
});

test("overlapping calls share a lock; a later message stays pending", async () => {
  const { records, message, start } = setup();
  message("two", "두 번째", 2);
  message("one", "첫 번째", 1);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = start({ request: async ({ input }) => {
    assert.deepEqual(input.messages.map(({ text }) => text), ["첫 번째", "두 번째"]);
    started.resolve();
    await release.promise;
    return { result: empty };
  } });
  await started.promise;
  assert.equal(records[key].run.status, "running");
  message("three", "이번 요청 이후", 3);
  assert.equal((await start({ request: () => assert.fail("duplicate") })).status, "busy");
  release.resolve();
  await first;
  assert.deepEqual(records[key].completed, ["one", "two"]);
  await start();
  assert.deepEqual(records[key].completed, ["one", "two", "three"]);
});

test("only stored complete messages are selected; another room is isolated", async () => {
  const { records, message, start } = setup();
  message("other", "인물: 연우 | 시계 수리공", 1, "other");
  assert.equal((await start()).status, "empty");
  message("completed-stream", "인물: 연우 | 시계 수리공", 1, roomId, "character");
  await start();
  assert.deepEqual(records[key].completed, ["completed-stream"]);
  assert.equal(records["room-analysis:other"], undefined);
});

test("provider error and malformed response allow retry without registration", async () => {
  const { records, message, start } = setup();
  message("one", "인물: 연우 | 시계 수리공");
  await assert.rejects(start({ request: async () => { throw new Error("API failed"); } }), /API failed/);
  assert.equal(records[key].run.status, "failed");
  await assert.rejects(start({ request: async () => ({ result: { ...empty, newCharacters: [{}] } }) }), /형식/);
  assert.deepEqual(records[key].completed, []);
  assert.deepEqual(records[key].characters, []);
  assert.equal((await start()).status, "done");
});

test("commit failure leaves previous archive and message state recoverable", async () => {
  const { records, storage, message, start } = setup();
  message("one", "인물: 연우 | 시계 수리공");
  await start();
  message("two", "장소: 흰돌 정원 | 샘물이 흐르는 정원", 2);
  await assert.rejects(start({ storage: { ...storage, async set(patch) {
    if (patch[key].completed.length === 2) throw new Error("storage failed");
    await storage.set(patch);
  } } }), /storage failed/);
  assert.deepEqual(records[key].characters, [sample]);
  assert.deepEqual(records[key].locations, []);
  assert.deepEqual(records[key].completed, ["one"]);
  assert.equal(records[key].run.status, "failed");
  await start();
  assert.deepEqual(records[key].locations, [place]);
});

test("interrupted analysis is available after its lease expires", async () => {
  const { records, message, start } = setup();
  message("one", "안녕");
  records[key] = { contentId, characters: [], locations: [], completed: [], run: {
    status: "running", ids: ["one"], until: 100
  } };
  assert.equal((await start({ now: () => 99 })).status, "busy");
  assert.equal((await start({ now: () => 100 })).status, "done");
  assert.deepEqual(records[key].completed, ["one"]);
});

test("limits are enforced and regular prose yields a valid empty mock result", async () => {
  const { records, message, start } = setup();
  for (let n = 0; n < 13; n++) message(String(n), "편지를 보냈다.", n + 1);
  assert.equal((await start()).count, 12);
  assert.equal((await start()).count, 1);
  assert.deepEqual(records[key].characters, []);
  message("oversized", "가".repeat(2001), 13);
  await assert.rejects(start(), /2,000자/);
  assert.equal(roomFixture({
    messages: [{ role: "user", text: "가".repeat(2001), speaker: "사용자" }],
    knownCharacters: [], knownLocations: []
  }), null);
});
