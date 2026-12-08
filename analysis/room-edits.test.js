const assert = require("node:assert/strict");
const { test } = require("node:test");
const edits = require("../extension/room-edits");
const { run } = require("../extension/room-archive");

const roomId = "room-a";
const contentId = "story";
const original = { name: "서윤", description: "원본 지도 제작자" };
const place = { name: "흰돌 정원", description: "샘물이 흐르는 정원" };
const newcomer = { name: "연우", description: "시계 수리공" };

function setup() {
  const records = {
    "room:room-a": { contentId, characters: [original] },
    "room:room-b": { contentId, characters: [original] },
    "room-analysis:room-a": {
      contentId, characters: [newcomer], locations: [place], completed: [], run: null
    },
    "message:room-a:one": {
      id: "one", contentId, order: 1, role: "user", speaker: "사용자", text: "정원에 다녀왔다."
    }
  };
  const queues = new Map();
  const locks = {
    async request(name, options, callback) {
      const active = queues.get(name);
      if (active && options.ifAvailable) return callback(null);
      const next = (active ?? Promise.resolve()).then(() => callback({ name }));
      const tail = next.catch(() => {});
      queues.set(name, tail);
      try { return await next; } finally { if (queues.get(name) === tail) queues.delete(name); }
    }
  };
  const storage = {
    async get() { return structuredClone(records); },
    async set(patch) { Object.assign(records, structuredClone(patch)); }
  };
  function view(kind, id = roomId) {
    return edits.view(kind, records["room:" + id], records["room-analysis:" + id], records[edits.key(id)]);
  }
  function save(kind, operation, entry, overrides = {}) {
    return edits.save({ roomId, contentId, kind, operation, entry, storage, locks, ...overrides });
  }
  function target(kind, name) {
    const entry = view(kind).find((item) => item.name === name);
    return { id: entry.id, previousName: entry.name, previousDescription: entry.description };
  }
  function analyze(request) {
    return run({ roomId, contentId, mode: "mock", storage, locks, request });
  }
  return { records, storage, view, save, target, analyze };
}

test("manually add a character and a location with an optional description", async () => {
  const { save, view } = setup();
  await save("characters", "add", { name: " 나래 " });
  await save("locations", "add", { name: "새벽 자료관", description: "자료 보관소" });
  assert.equal(view("characters").at(-1).name, "나래");
  assert.equal(view("characters").at(-1).description, "");
  assert.equal(view("locations").at(-1).description, "자료 보관소");
});

test("rename and edit creator and AI entries with immutable original data", async () => {
  const { save, view, target, records } = setup();
  await save("characters", "edit", { ...target("characters", original.name), name: "서하", description: "새 설명" });
  await save("locations", "edit", { ...target("locations", place.name), name: "빛 정원", description: "" });
  assert.deepEqual(records["room:room-a"].characters, [original]);
  assert.deepEqual(records["room-analysis:room-a"].locations, [place]);
  assert.equal(view("characters")[0].original.description, original.description);
  assert.equal(view("characters")[0].name, "서하");
  assert.equal(view("characters")[0].description, "새 설명");
  assert.equal(view("locations")[0].name, "빛 정원");
  assert.equal(view("locations")[0].description, "");
});

test("blank names and normalized duplicate names are rejected on add or edit", async () => {
  const { save, target } = setup();
  await assert.rejects(save("characters", "add", { name: "   " }), /이름/);
  await assert.rejects(save("locations", "add", { name: "흰돌   정원" }), /이미 등록/);
  await assert.rejects(save("characters", "edit",
    { ...target("characters", newcomer.name), name: "서윤" }), /이미 등록/);
});

test("delete creator and AI location, block re-registration, and restore manually", async () => {
  const { save, target, view, analyze, records } = setup();
  await save("characters", "delete", target("characters", original.name));
  await save("locations", "delete", target("locations", place.name));
  assert.deepEqual(view("characters").map(({ name }) => name), ["연우"]);
  assert.deepEqual(view("locations"), []);
  await analyze(async ({ input }) => {
    assert(input.knownCharacters.includes(original.name));
    assert(input.knownLocations.includes(place.name));
    return { result: { newCharacters: [{ ...original, messageIndex: 0 }], newLocations: [{ ...place, messageIndex: 0 }], locationUpdates: [] } };
  });
  assert.deepEqual(view("locations"), []);
  assert.equal(view("characters").length, 1);
  await save("characters", "add", { name: original.name, description: "직접 복원" });
  await save("locations", "add", { name: place.name });
  assert.equal(view("characters")[0].description, "직접 복원");
  assert.equal(view("locations").length, 1);
  assert.equal(view("locations")[0].original.description, place.description);
  const saved = records[edits.key(roomId)];
  assert.deepEqual(saved.characters.blocked, []);
  assert.deepEqual(saved.locations.blocked, []);
  assert.equal(records["room:room-a"].characters[0].description, original.description);
});

test("an AI request in flight respects manual rename, deletion and new entry at commit", async () => {
  const { save, target, view, analyze, records } = setup();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const ongoing = analyze(async () => {
    started.resolve();
    await release.promise;
    return { result: {
      newCharacters: [
        { ...original, messageIndex: 0 }, { name: "서하", description: "AI 설명", messageIndex: 0 },
        { name: "가람", description: "AI 설명", messageIndex: 0 }, { name: "나래", description: "새 인물", messageIndex: 0 }
      ],
      newLocations: [{ ...place, messageIndex: 0 }], locationUpdates: []
    } };
  });
  await started.promise;
  await save("characters", "edit", { ...target("characters", original.name), name: "서하", description: "사용자 설명" });
  await save("characters", "add", { name: "가람", description: "수동 등록" });
  await save("locations", "delete", target("locations", place.name));
  release.resolve();
  assert.equal((await ongoing).characters, 1);
  assert.deepEqual(view("characters").map(({ name }) => name), ["서하", "연우", "나래", "가람"]);
  assert.equal(view("characters")[0].description, "사용자 설명");
  assert.equal(view("characters").at(-1).description, "수동 등록");
  assert.deepEqual(view("locations"), []);
  assert.deepEqual(records["room-analysis:room-a"].completed, ["one"]);
});

test("renamed manual and AI names remain reserved across reload and room isolation", async () => {
  const { save, target, view, analyze, records } = setup();
  await save("characters", "add", { name: "새 인물" });
  await save("characters", "edit", { ...target("characters", "새 인물"), name: "새 이름" });
  await save("characters", "edit", { ...target("characters", newcomer.name), name: "연서" });
  await analyze(async ({ input }) => {
    assert(input.knownCharacters.includes("새 인물"));
    assert(input.knownCharacters.includes("연우"));
    return { result: { newCharacters: [{ ...newcomer, messageIndex: 0 }, { name: "새 인물", description: "", messageIndex: 0 }],
      newLocations: [], locationUpdates: [] } };
  });
  const restored = structuredClone(records);
  assert.deepEqual(edits.view("characters", restored["room:room-a"],
    restored["room-analysis:room-a"], restored[edits.key(roomId)]).map(({ name }) => name),
  ["서윤", "연서", "새 이름"]);
  assert.deepEqual(view("characters", "room-b").map(({ name }) => name), ["서윤"]);
});

test("storage errors and stale forms preserve saved edits", async () => {
  const { save, target, storage, view } = setup();
  const old = target("characters", original.name);
  await save("characters", "edit", { ...old, name: "서하", description: "사용자 설명" });
  await assert.rejects(save("characters", "delete", old), /최신 목록/);
  await assert.rejects(save("characters", "delete", target("characters", "서하"), {
    storage: { ...storage, async set() { throw new Error("storage failure"); } }
  }), /storage failure/);
  assert.equal(view("characters")[0].name, "서하");
  assert.equal(view("characters")[0].description, "사용자 설명");
});

test("simultaneous manual edits serialize with a fresh read", async () => {
  const { save, view } = setup();
  const outcomes = await Promise.allSettled([
    save("locations", "add", { name: "달빛 나루" }),
    save("locations", "add", { name: "달빛   나루" }),
    save("characters", "add", { name: "가람" })
  ]);
  assert.deepEqual(outcomes.map(({ status }) => status), ["fulfilled", "rejected", "fulfilled"]);
  assert.equal(view("locations").length, 2);
  assert.equal(view("characters").length, 3);
});
