const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const StoryRoomArchive = require("../extension/room-archive");
const StoryRoomEdits = require("../extension/room-edits");
const StoryRoomPositions = require("../extension/room-positions");
const StoryTimelineView = require("../extension/timeline-view");

const script = readFileSync(require.resolve("../site/evaluation"), "utf8");
const story = "여행자 미루는 바닷가 등대에 도착했다.";
const successfulResult = {
  newCharacters: [{ name: "미루", description: "여행자", messageIndex: 0 }],
  newLocations: [{ name: "등대", description: "바닷가", messageIndex: 0 }],
  locationUpdates: [{ characterName: "미루", locationName: "등대", status: "UPDATED", messageIndex: 0 }]
};

function setup(mode) {
  let submit;
  const requests = [];
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "", children: [], replaceChildren(...items) { this.children = items; }
    });
    return elements.get(id);
  }
  const form = element("#evaluation");
  form.querySelector = element;
  form.addEventListener = (_event, handler) => { submit = handler; };
  element("#story").value = story;
  let failure;
  runInNewContext(script, {
    document: { querySelector: element, getElementById: element, createElement: () => ({}) },
    crypto: { randomUUID }, TextEncoder,
    navigator: { locks: { request: async (_key, _options, action) => action({}) } },
    StoryRoomArchive, StoryRoomEdits, StoryRoomPositions, StoryTimelineView,
    async fetch(_url, options) {
      const post = options.method === "POST";
      requests.push(post ? JSON.parse(options.body) : null);
      if (failure === (post ? 429 : 401)) return Response.json({ error: "요청 거절" }, { status: failure });
      if (post && failure === 502) return Response.json({ error: "분석 서비스 오류" }, { status: 502 });
      return Response.json(post ? { mode, result: successfulResult } : { mode });
    }
  });
  return { element, requests, submit: () => submit({ preventDefault() {} }), fail: (value) => { failure = value; } };
}

test("standalone OpenAI mode requires consent before posting a fictional story", async () => {
  const demo = setup("openai");
  await demo.submit();
  assert.deepEqual(demo.requests, [null]);
  assert.equal(demo.element("#story").value, story);
  demo.element("#allow-openai").checked = true;
  await demo.submit();
  assert.equal(demo.requests.at(-1).input.messages[0].text, story);
  assert.equal(demo.requests.at(-1).mode, "openai");
  assert.match(demo.element("characters").children[0].textContent, /미루.*등대/);
  assert.match(demo.element("locations").children[0].textContent, /등대/);
  assert.ok(demo.element("timeline").children.length > 0);
});

test("Mock needs no consent and later auth, quota and analysis failures preserve the draft and archive", async () => {
  const demo = setup("mock");
  await demo.submit();
  assert.equal(demo.requests.at(-1).mode, "mock");
  const characters = demo.element("characters").children;
  const timeline = demo.element("timeline").children;
  assert.ok(characters.length);
  assert.ok(timeline.length);
  for (const status of [401, 429, 502]) {
    demo.fail(status);
    demo.element("#story").value = story;
    const previous = demo.requests.length;
    await demo.submit();
    assert.match(demo.element("#status").textContent, /분석 실패/);
    assert.equal(demo.element("#story").value, story);
    assert.equal(demo.element("characters").children, characters);
    assert.equal(demo.element("timeline").children, timeline);
    assert.equal(demo.requests.length - previous, status === 401 ? 1 : 2);
  }
});
