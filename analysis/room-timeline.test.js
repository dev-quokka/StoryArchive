const assert = require("node:assert/strict");
const { test } = require("node:test");
const { analyze } = require("./analyze");
const { roomFixture } = require("./room-input");
const { run, state } = require("../extension/room-archive");
const edits = require("../extension/room-edits");
const { ensure } = require("../extension/room-initial");

const contentId = "story";
const roomId = "A";
const key = "room-analysis:" + roomId;
const empty = { newCharacters: [], newLocations: [], locationUpdates: [] };

function setup() {
  const records = {
    "room:A": { contentId, characters: [{ name: "서윤", description: "원본" }] },
    "room:B": { contentId, characters: [{ name: "서윤", description: "원본" }] }
  };
  const held = new Set();
  const locks = { async request(name, options, callback) {
    if (held.has(name)) {
      assert(options.ifAvailable);
      return callback(null);
    }
    held.add(name);
    try { return await callback({ name }); } finally { held.delete(name); }
  }};
  const storage = {
    async get(keys) {
      if (keys == null) return structuredClone(records);
      return structuredClone(Object.fromEntries([keys].flat().filter((key) => key in records)
        .map((key) => [key, records[key]])));
    },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  function message(order, text, room = roomId) {
    const id = "m" + order;
    const messageKey = "message:" + room + ":" + id;
    records[messageKey] = { id, contentId, order, role: "user", speaker: "사용자", text };
    return messageKey;
  }
  const mock = ({ input }) => analyze(roomFixture(input), { mode: "mock" }, () => assert.fail("network"));
  const start = (request = mock, overrides = {}) =>
    run({ roomId, contentId, mode: "mock", storage, locks, request, now: () => 1234, ...overrides });
  function edit(kind, operation, entry) {
    return edits.save({ roomId, contentId, kind, operation, entry, storage, locks });
  }
  return { records, storage, locks, message, start, edit };
}

test("new character and new location share evidence when first registered in the same message", async () => {
  const { records, message, start } = setup();
  message(2, "인물: 나래 | 기록관\n장소: 정원 | 꽃이 피는 곳");
  message(1, "아침이었다.");
  await start();
  const timeline = records[key].timeline;
  assert.equal(timeline.length, 2);
  assert.deepEqual(timeline.map(({ type, subject, messageId, messageOrder, roomId, createdAt }) =>
    [type, subject.id, subject.name, messageId, messageOrder, roomId, createdAt]), [
      ["character_added", "ai:0", "나래", "m2", 2, "A", 1234],
      ["location_added", "ai:0", "정원", "m2", 2, "A", 1234]
    ]);
  assert.notEqual(timeline[0].id, timeline[1].id);
  assert(!Object.hasOwn(timeline[0], "text"));
  assert.deepEqual(records[key].characters, [{ name: "나래", description: "기록관" }]);
});

test("only a committed change of confirmed location is recorded with the final evidence", async () => {
  const { records, message, start } = setup();
  message(1, "장소: 정원 | 꽃\n장소: 도서관 | 책\n장소: 광장 | 분수\n위치: 서윤 | 정원");
  await start();
  assert.equal(records[key].timeline.filter(({ type }) => type === "character_moved").length, 0);
  message(2, "위치: 서윤 | 도서관");
  message(3, "위치: 서윤 | 광장");
  message(4, "이동 중: 서윤");
  await start();
  const moved = records[key].timeline.filter(({ type }) => type === "character_moved");
  assert.equal(moved.length, 1);
  assert.deepEqual(moved[0].subject, { id: "base:0", name: "서윤" });
  assert.deepEqual(moved[0].from, { id: "ai:0", name: "정원" });
  assert.deepEqual(moved[0].to, { id: "ai:2", name: "광장" });
  assert.equal(moved[0].messageId, "m3");
  assert.equal(records[key].positions["base:0"].status, "UNKNOWN");
});

test("duplicate registrations, same place, UNKNOWN, UNCHANGED and ordinary mentions add no events", async () => {
  const { records, message, start } = setup();
  message(1, "인물: 나래 | 기록관\n장소: 정원 | 꽃\n위치: 서윤 | 정원");
  await start();
  const timeline = structuredClone(records[key].timeline);
  message(2, "인물: 서윤 | 기존\n인물: 나래 | 중복\n장소: 정원 | 중복\n위치: 서윤 | 정원");
  message(3, "이동 중: 서윤");
  message(4, "유지: 서윤");
  message(5, "서윤은 내일 도서관에 갈 계획이라고 말했다.");
  await start();
  assert.deepEqual(records[key].timeline, timeline);
});

test("manual add, rename and deletion preserve historic snapshots and tombstones", async () => {
  const { records, message, start, edit } = setup();
  message(1, "인물: 나래 | 기록관\n장소: 정원 | 꽃\n장소: 광장 | 분수\n위치: 나래 | 정원");
  await start();
  message(2, "위치: 나래 | 광장");
  await start();
  const historic = structuredClone(records[key].timeline);
  await edit("characters", "add", { name: "수동 인물" });
  await edit("characters", "edit", { id: "ai:0", previousName: "나래", previousDescription: "기록관",
    name: "연우", description: "편집 내용" });
  await edit("locations", "delete", { id: "ai:1", previousName: "광장", previousDescription: "분수" });
  message(3, "인물: 나래 | 중복\n장소: 광장 | 삭제된 장소");
  await start();
  assert.deepEqual(records[key].timeline, historic);
  assert.equal(records[key].timeline.at(-1).subject.name, "나래");
  assert.equal(records[key].timeline.at(-1).to.name, "광장");
});

test("creator initialization alone creates no timeline and old completed messages are not replayed", async () => {
  const { records, message, storage, locks, start } = setup();
  records["room:A"].initialStatus = "unavailable";
  records[key] = { contentId, characters: [], locations: [], completed: ["m1"], run: null };
  message(1, "인물: 이전 인물 | 과거");
  await ensure({ roomId, contentId }, { status: "available", characters: [
    { name: "아린", description: "크리에이터 원본" }
  ] }, storage, locks);
  assert.equal((await start(() => assert.fail("old message replayed"))).status, "empty");
  assert.deepEqual(state(contentId, records[key]).timeline, []);
  assert.equal(records["room:A"].characters.at(-1).name, "아린");
});

test("invalid or missing response evidence rejects the batch on server and extension", async () => {
  const { records, message, start } = setup();
  message(1, "인물: 나래 | 기록관");
  for (const messageIndex of [-1, undefined, 1]) {
    await assert.rejects(start(async () => ({ result: { ...empty, newCharacters: [
      { name: "나래", description: "기록관", messageIndex }
    ] } })), /근거 인덱스/);
  }
  const fixture = roomFixture({ knownCharacters: [], knownLocations: [],
    messages: [{ role: "user", speaker: "사용자", text: "인물: 나래 | 기록관" }] });
  fixture.expected.newCharacters[0].messageIndex = 1;
  await assert.rejects(analyze(fixture, { mode: "mock" }), /근거 인덱스/);
  assert.deepEqual(records[key].characters, []);
  assert.deepEqual(records[key].completed, []);
  assert.deepEqual(records[key].timeline, []);
});

test("missing, moved and reordered evidence is rejected before saving", async () => {
  for (const change of ["missing", "other-room", "new-order"]) {
    const { records, message, start } = setup();
    const messageKey = message(1, "인물: 나래 | 기록관");
    await assert.rejects(start(async () => {
      if (change === "new-order") records[messageKey].order = 2;
      else {
        if (change === "other-room") records["message:B:m1"] = records[messageKey];
        delete records[messageKey];
      }
      return { result: { ...empty, newCharacters: [{ name: "나래", description: "기록관", messageIndex: 0 }] } };
    }), /근거 메시지와 순서/);
    assert.deepEqual(records[key].timeline, []);
    assert.deepEqual(records[key].completed, []);
  }
});

test("request failure and commit failure preserve prior state and retry records the change once", async () => {
  const { records, storage, message, start } = setup();
  message(1, "장소: 정원 | 꽃");
  await start();
  const prior = structuredClone(records[key]);
  message(2, "인물: 나래 | 기록관");
  await assert.rejects(start(async () => { throw Error("stub failure"); }), /stub failure/);
  await assert.rejects(start(undefined, { storage: {
    ...storage, async set(patch) {
      if (patch[key].completed.length === 2) throw Error("commit failure");
      await storage.set(patch);
    }
  }}), /commit failure/);
  for (const field of ["timeline", "characters", "locations", "completed", "positions"]) {
    assert.deepEqual(records[key][field], prior[field]);
  }
  await start();
  assert.equal((await start()).status, "empty");
  assert.equal(records[key].timeline.length, 2);
});

test("another tab cannot commit a duplicate, while a different room restores its own timeline", async () => {
  const { storage, message, start } = setup();
  message(1, "인물: 나래 | 기록관");
  message(1, "인물: 나래 | 기록관", "B");
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = start(async ({ input }) => {
    entered.resolve();
    await release.promise;
    return analyze(roomFixture(input), { mode: "mock" });
  });
  await entered.promise;
  assert.equal((await start(() => assert.fail("second request"))).status, "busy");
  await start(undefined, { roomId: "B" });
  release.resolve();
  await first;
  const restored = await storage.get(["room-analysis:A", "room-analysis:B"]);
  const timelineA = state(contentId, restored["room-analysis:A"]).timeline;
  const timelineB = state(contentId, restored["room-analysis:B"]).timeline;
  assert.equal(timelineA.length, 1);
  assert.equal(timelineB.length, 1);
  assert.notEqual(timelineA[0].id, timelineB[0].id);
  assert.equal(timelineB[0].roomId, "B");
});
