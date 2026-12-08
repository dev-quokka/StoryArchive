const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const script = readFileSync(require.resolve("../extension/analysis-worker"), "utf8");
const validSender = { id: "test-extension", frameId: 0, url: "http://127.0.0.1:8000/room.html" };

function worker({ mode, code, responses = [] } = {}) {
  let listener;
  const requests = [];
  runInNewContext(script, {
    importScripts() {}, StoryArchiveRoom: { identify: () => true }, AbortSignal,
    chrome: {
      storage: {
        local: { async get() { return { analysisServer: mode }; } },
        session: { async get() { return { analysisAccessCode: code }; } }
      },
      runtime: { id: validSender.id, onMessage: { addListener(callback) { listener = callback; } } }
    },
    async fetch(url, options) {
      requests.push({ url, ...options });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return Response.json(next.body, { status: next.status ?? 200 });
    }
  });
  return {
    requests,
    send(input, sender = validSender) {
      return new Promise((resolve) => {
        if (!listener({ type: "story-archive:direct-analysis", input }, sender, resolve)) resolve();
      });
    }
  };
}

const issueCode = () => randomBytes(24).toString("base64url");

test("Render uses the session code for GET and POST and forwards only approved analysis input", async () => {
  const code = issueCode();
  const service = worker({ mode: "render", code, responses: [{ body: { mode: "mock" } }, { body: { result: {} } }] });
  const input = { messages: [{ text: "가상 스토리" }] };
  assert.ok((await service.send(input)).data);
  assert.equal(service.requests.length, 2);
  for (const request of service.requests) {
    assert.equal(request.url, "https://storyarchive.onrender.com/api/story-analysis");
    assert.equal(request.headers.Authorization, "Bearer " + code);
    assert.equal(request.redirect, "error");
  }
  assert.deepEqual(JSON.parse(service.requests[1].body), { mode: "mock", input });
});

test("default local mode retains the existing route without sending the session code", async () => {
  const service = worker({ code: issueCode(), responses: [{ body: { mode: "openai" } }, { body: { result: {} } }] });
  assert.ok((await service.send({})).data);
  for (const request of service.requests) {
    assert.equal(request.url, "http://127.0.0.1:8000/api/story-analysis");
    assert.equal(request.headers.Authorization, undefined);
  }
});

test("a missing code or untrusted sender cannot make a network request", async () => {
  const service = worker({ mode: "render" });
  assert.match((await service.send({})).error, /코드를 저장/);
  assert.equal(await service.send({}, { ...validSender, frameId: 2 }), undefined);
  assert.equal(service.requests.length, 0);
});

test("Render refuses OpenAI mode and reports auth, quota, and connection failures", async () => {
  const cases = [
    [[{ body: { mode: "openai" } }], /Mock 모드만/, 1],
    [[{ status: 401, body: {} }], /만료·폐기/, 1],
    [[{ body: { mode: "mock" } }, { status: 429, body: {} }], /횟수 한도/, 2],
    [[new Error("fixture network error")], /연결할 수 없습니다/, 1]
  ];
  for (const [responses, expected, count] of cases) {
    const service = worker({ mode: "render", code: issueCode(), responses });
    assert.match((await service.send({})).error, expected);
    assert.equal(service.requests.length, count);
  }
});
