const assert = require("node:assert/strict");
const { test } = require("node:test");
const { create } = require("../extension/message-reference");

function setup(get, navigation) {
  let active = true;
  const previews = [];
  const effects = [];
  let dispose;
  const reference = create({
    session: { roomId: "A", contentId: "story", active: () => active, onDispose: (fn) => { dispose = fn; } },
    storage: { get }, navigation,
    onRevealed: () => effects.push("revealed"),
    showPreview: (...args) => previews.push(args)
  });
  return { reference, previews, effects, stop() { active = false; dispose(); } };
}

test("successful exact-ID navigation invokes the panel action and never reads storage", async () => {
  const { reference, previews, effects } = setup(() => assert.fail("unexpected storage read"), {
    clear() {}, reveal(id) { assert.equal(id, "exact-message-id"); return true; }, recent() { return true; }
  });
  await reference.open("exact-message-id");
  assert.deepEqual(previews, [["exact-message-id", null]]);
  assert.deepEqual(effects, ["revealed"]);
  assert.equal(reference.recent(), true);
});

test("unsupported navigation loads only the current room's stored evidence", async () => {
  const { reference, previews, effects } = setup(async (key) => {
    assert.equal(key, "message:A:m");
    return { [key]: { id: "m", contentId: "story", text: "<b>가상 대화</b>", speaker: "나래" } };
  });
  await reference.open("m");
  assert.deepEqual(previews.at(-1), ["m", { status: "saved", text: "<b>가상 대화</b>", speaker: "나래" }]);
  assert.deepEqual(effects, []);
});

test("missing or mismatched evidence and storage errors return a safe missing state", async () => {
  for (const record of [undefined, { id: "m", contentId: "other", text: "다른 콘텐츠" },
    { id: "other", contentId: "story", text: "다른 메시지" }, new Error("storage failure")]) {
    const { reference, previews, effects } = setup(async (key) => {
      if (record instanceof Error) throw record;
      return { [key]: record, "message:B:m": { id: "m", contentId: "story", text: "다른 방" } };
    });
    await reference.open("m");
    assert.deepEqual(previews.at(-1), ["m", { status: "missing" }]);
    assert.deepEqual(effects, []);
  }
});

test("a slow preview cannot replace a later jump or complete after session disposal", async () => {
  const old = Promise.withResolvers();
  const next = Promise.withResolvers();
  const { reference, previews, effects, stop } = setup(
    (key) => key.endsWith(":old") ? old.promise : next.promise,
    { clear() {}, reveal(id) { return id === "visible"; } }
  );
  const waiting = reference.open("old");
  await reference.open("visible");
  old.resolve({ "message:A:old": { id: "old", contentId: "story", text: "가상 대화" } });
  await waiting;
  assert.deepEqual(previews.at(-1), ["visible", null]);
  assert.deepEqual(effects, ["revealed"]);
  const interrupted = reference.open("next");
  stop();
  next.resolve({});
  await interrupted;
  assert.deepEqual(previews.at(-1), ["next", { status: "loading" }]);
});
