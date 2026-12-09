const assert = require("node:assert/strict");
const { test } = require("node:test");
const { analyze } = require("./analyze");
const { roomFixture } = require("./room-input");
const { run } = require("../extension/room-archive");
const { view, save } = require("../extension/room-edits");
const { describe } = require("../extension/room-positions");

const contentId = "story";
const roomId = "a";
const key = "room-analysis:a";
const empty = { newCharacters: [], newLocations: [], locationUpdates: [] };
const at = (characterName, locationName, messageIndex = 0) =>
  ({ characterName, locationName, messageIndex, status: "UPDATED" });

function setup() {
  const archive = { contentId, characters: [{ name: "서윤" }, { name: "도현" }] };
  const records = {
    "room:a": archive, "room:b": archive,
    [key]: { contentId, characters: [], locations: [{ name: "등대" }, { name: "정원" }], completed: [], run: null }
  };
  const locks = { request: async (name, options, callback) => callback({ name }) };
  const storage = {
    async get() { return structuredClone(records); },
    async set(value) { Object.assign(records, structuredClone(value)); }
  };
  let order = 0;
  function message(text, room = roomId, position = ++order) {
    const id = "m" + position;
    records["message:" + room + ":" + id] = { id, role: "user", speaker: "사용자", contentId, text, order: position };
  }
  const mock = async ({ input }) => analyze(roomFixture(input), { mode: "mock" });
  const start = (request = mock, override = {}) => run({ roomId, contentId, mode: "mock", storage, locks, request, ...override });
  const rows = (kind) => view(kind, archive, records[key], records["room-edits:a"]);
  function label(id = "base:0") {
    return describe(records[key].positions?.[id], rows("locations"));
  }
  async function edit(kind, id, operation, name) {
    const previous = rows(kind).find((row) => row.id === id);
    return save({ roomId, contentId, kind, operation, storage, locks, entry: {
      id, name, description: "", previousName: previous.name, previousDescription: previous.description
    } });
  }
  return { records, storage, message, start, rows, label, edit };
}

test("initial location and movement record the actual stored evidence message ID", async () => {
  const { message, start, label, records } = setup();
  assert.equal(label(), "확인된 위치 없음");
  message("위치: 서윤 | 등대");
  await start();
  assert.match(label(), /등대/);
  message("위치: 서윤 | 정원");
  await start(async ({ input }) => {
    assert.deepEqual(input.knownPositions, [{ characterName: "서윤", status: "UPDATED", lastConfirmedLocation: "등대" }]);
    return analyze(roomFixture(input), { mode: "mock" });
  });
  assert.match(label(), /정원/);
  assert.equal(records[key].positions["base:0"].confirmed.messageId, "m2");
});

test("new character and place from one result are linked", async () => {
  const { message, start, label, rows } = setup();
  message("인물: 연우 | 기록관\n장소: 새벽 자료관 | 붉은 벽돌\n위치: 연우 | 새벽 자료관");
  await start();
  assert.equal(rows("characters").at(-1).name, "연우");
  assert.match(label(rows("characters").at(-1).id), /새벽 자료관/);
});

for (const [type, text] of [
  ["mention", "서윤은 정원에 대해 이야기했다."],
  ["memory and future plan", "서윤은 예전에 정원에서 일했고 내일도 갈 예정이다."],
  ["ordinary talk", "서윤은 조용히 고개를 끄덕였다."]
]) {
  test("unchanged · " + type, async () => {
    const { message, start, records } = setup();
    message("위치: 서윤 | 등대");
    await start();
    const saved = structuredClone(records[key].positions);
    message(text);
    await start(async () => ({ result: { ...empty, locationUpdates: [
      { characterName: "서윤", status: "UNCHANGED", locationName: null, messageIndex: 0 }
    ] } }));
    assert.deepEqual(records[key].positions, saved);
  });
}

test("departure preserves last confirmed location and does not imply destination arrival", async () => {
  const { message, start, label, records } = setup();
  message("위치: 서윤 | 등대");
  message("이동 중: 서윤");
  await start();
  assert.match(label(), /현재 위치 확인 불가.*등대/);
  assert.equal(records[key].positions["base:0"].messageId, "m2");
  assert.equal(records[key].positions["base:0"].confirmed.messageId, "m1");
});

test("multiple people and events use message order, then event order within one message", async () => {
  const { message, start, label } = setup();
  message("두 사람은 등대에 도착했다.");
  message("서윤은 정원에 들렀다가 떠났다.");
  await start(async () => ({ result: { ...empty, locationUpdates: [
    at("서윤", "정원", 1), at("서윤", "등대"), at("도현", "등대"),
    { characterName: "서윤", locationName: null, status: "UNKNOWN", messageIndex: 1 }
  ] } }));
  assert.match(label(), /현재 위치 확인 불가.*정원/);
  assert.equal(label("base:1"), "마지막으로 확인된 위치: 등대");
});

test("late completion of older messages cannot rewind current status", async () => {
  const { message, start, label, records } = setup();
  message("이동 중: 서윤", roomId, 3);
  await start();
  message("위치: 서윤 | 등대", roomId, 1);
  await start();
  assert.match(label(), /현재 위치 확인 불가.*등대/);
  assert.equal(records[key].positions["base:0"].order, 3);
});

test("unresolved names and a visible name that collides with an alias do not change location", async () => {
  const { message, start, label, edit, records } = setup();
  message("위치: 서윤 | 등대");
  await start();
  await edit("characters", "base:0", "edit", "서하");
  await edit("characters", "base:1", "edit", "서윤");
  message("모호한 위치");
  await start(async () => ({ result: { ...empty, locationUpdates: [
    at("서윤", "정원"), at("서하", "후보 장소"), at("누군가", "정원")
  ] } }));
  assert.match(label(), /등대/);
  assert.equal(records[key].positions["base:1"], undefined);
});

test("renames retain stable links and manual deletion during analysis cannot revive entries", async () => {
  const { message, start, label, edit, rows, records } = setup();
  message("위치: 서윤 | 등대");
  await start();
  await edit("characters", "base:0", "edit", "서하");
  await edit("locations", "ai:0", "edit", "달빛 등대");
  assert.match(label(), /달빛 등대/);
  message("서윤이 등대에 있었다.");
  await start(async () => {
    await edit("characters", "base:1", "delete");
    await edit("locations", "ai:0", "delete");
    return { result: {
      newCharacters: [{ name: "도현", description: "", messageIndex: 0 }],
      newLocations: [{ name: "등대", description: "", messageIndex: 0 }],
      locationUpdates: [at("서윤", "등대"), at("도현", "정원")]
    } };
  });
  assert.equal(rows("characters").length, 1);
  assert.equal(rows("locations").length, 1);
  assert.equal(records[key].positions["base:0"].confirmed.messageId, "m1");
  assert.equal(records[key].positions["base:1"], undefined);
  assert.doesNotMatch(label(), /등대/);
});

test("an old name resolves to the renamed item when the match is unique", async () => {
  const { message, start, label, edit } = setup();
  await edit("characters", "base:0", "edit", "서하");
  await edit("locations", "ai:0", "edit", "달빛 등대");
  message("위치: 서윤 | 등대");
  await start();
  assert.match(label(), /달빛 등대/);
});

test("position survives reload and errors; other rooms do not inherit it", async () => {
  const { message, start, records, storage, label } = setup();
  message("위치: 서윤 | 등대");
  await start();
  const saved = structuredClone(records[key].positions);
  message("위치: 서윤 | 정원");
  await assert.rejects(start(async () => { throw new Error("request failed"); }), /request failed/);
  await assert.rejects(start(undefined, { storage: {
    ...storage, async set(patch) {
      if (patch[key].completed.length === 2) throw new Error("commit failed");
      return storage.set(patch);
    }
  } }), /commit failed/);
  await assert.rejects(start(async () => ({ result: { ...empty, locationUpdates: [at("서윤", "정원", 4)] } })), /형식/);
  assert.deepEqual((await storage.get())[key].positions, saved);
  assert.match(label(), /등대/);
  message("위치: 서윤 | 정원", "b");
  await start(undefined, { roomId: "b" });
  assert.deepEqual(records["room-analysis:b"].positions, {});
  assert.deepEqual(records[key].positions, saved);
});

test("Stubbed room Responses request uses one expanded schema and rejects invalid event tuples", async () => {
  const fixture = roomFixture({ knownCharacters: ["서윤"], knownLocations: ["등대"],
    messages: [{ speaker: "사용자", role: "user", text: "서윤은 등대에 도착했다." }] });
  const settings = { mode: "openai", key: "stub", model: "stub" };
  let calls = 0;
  const respond = (event) => async (url, options) => {
    calls++;
    const body = JSON.parse(options.body);
    const fields = body.text.format.schema.properties;
    assert.deepEqual(fields.newCharacters.items.properties.messageIndex.enum, [0]);
    const [arrival, other] = fields.locationUpdates.items.anyOf;
    assert.deepEqual(arrival.properties.messageIndex.enum, [0]);
    assert.deepEqual(arrival.properties.status.enum, ["UPDATED"]);
    assert.equal(arrival.properties.locationName.type, "string");
    assert.deepEqual(other.properties.status.enum, ["UNKNOWN", "UNCHANGED"]);
    assert.equal(other.properties.locationName.type, "null");
    assert.match(body.instructions, /UNKNOWN/);
    return { ok: true, json: async () => ({ status: "completed", output: [{
      type: "message", content: [{ type: "output_text", text: JSON.stringify({ ...empty, locationUpdates: [event] }) }]
    }] }) };
  };
  assert.equal((await analyze(fixture, settings, respond(at("서윤", "등대")))).result.locationUpdates.length, 1);
  assert.equal(calls, 1);
  await assert.rejects(analyze(fixture, settings, respond(at("서윤", "등대", 2))), /인덱스/);
  await assert.rejects(analyze(fixture, settings, respond({ ...at("서윤", "등대"), status: "UNKNOWN" })), /장소/);
  const unresolved = await analyze(fixture, settings, respond(at("서윤", "미등록 장소")));
  assert.deepEqual(unresolved.result.locationUpdates, []);
});
