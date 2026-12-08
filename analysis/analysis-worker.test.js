const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const StoryArchiveRoom = require("../extension/archive-room");

const script = readFileSync(require.resolve("../extension/analysis-worker"), "utf8");
const validSender = { id: "test-extension", frameId: 0,
  url: "http://127.0.0.1:8000/room.html?roomId=00000000-0000-4000-8000-000000000001" };
const evaluationSender = { ...validSender, url: "https://storyarchive.onrender.com/extension-demo" };
const zetaSender = { ...validSender, url: "https://zeta-ai.io/ko/rooms/00000000-0000-4000-8000-000000000001" };

function worker({ mode, code, responses = [] } = {}) {
  let listener;
  const requests = [];
  runInNewContext(script, {
    importScripts() {}, StoryArchiveRoom, AbortSignal,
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
    send(input, sender = validSender, allowOpenAI) {
      return new Promise((resolve) => {
        if (!listener({ type: "story-archive:direct-analysis", input, allowOpenAI }, sender, resolve)) resolve();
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

test("explicit local mode retains the existing route without sending the session code", async () => {
  const service = worker({ mode: "local", code: issueCode(), responses: [{ body: { mode: "openai" } }, { body: { result: {} } }] });
  assert.ok((await service.send({})).data);
  for (const request of service.requests) {
    assert.equal(request.url, "http://127.0.0.1:8000/api/story-analysis");
    assert.equal(request.headers.Authorization, undefined);
  }
});

test("a missing code or untrusted sender cannot make a network request", async () => {
  const service = worker();
  assert.match((await service.send({}, zetaSender, true)).error, /코드를 저장/);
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

test("the evaluation page uses Render and posts fictional input after explicit consent", async () => {
  const service = worker({ mode: "local", code: issueCode(),
    responses: [{ body: { mode: "openai" } }, { body: { mode: "openai" } }, { body: { result: {} } }] });
  const input = { messages: [{ text: "가상 여행자 미루는 등대에 도착했다." }] };
  assert.match((await service.send(input, evaluationSender, false)).error, /동의/);
  assert.equal(service.requests.length, 1);
  assert.ok((await service.send(input, evaluationSender, true)).data);
  assert.equal(service.requests.length, 3);
  assert.equal(service.requests[2].url, "https://storyarchive.onrender.com/api/story-analysis");
  assert.deepEqual(JSON.parse(service.requests[2].body), { mode: "openai", input });
});

test("consent cannot enable Render OpenAI from local or unsupported pages", async () => {
  const service = worker({ mode: "render", code: issueCode(), responses: [{ body: { mode: "openai" } }] });
  assert.match((await service.send({}, validSender, true)).error, /Mock 모드만/);
  assert.equal(await service.send({}, { ...validSender, url: "https://zeta-ai.io/ko" }, true), undefined);
  assert.equal(await service.send({}, { ...evaluationSender, url: evaluationSender.url + "-copy" }, true), undefined);
  assert.equal(await service.send({}, { ...evaluationSender, frameId: 1 }, true), undefined);
  assert.equal(service.requests.length, 1);
});

test("a supported zeta room defaults to Render and sends a fictional story only after consent", async () => {
  const service = worker({ code: issueCode(), responses: [
    { body: { mode: "openai" } }, { body: { mode: "openai" } }, { body: { result: {} } }
  ] });
  const input = { messages: [{ text: "가상 여행자 미루가 등대에 도착했다." }] };
  assert.match((await service.send(input, zetaSender, false)).error, /동의/);
  assert.equal(service.requests.length, 1);
  assert.equal(service.requests[0].body, undefined);
  assert.ok((await service.send(input, zetaSender, true)).data);
  assert.equal(service.requests[2].url, "https://storyarchive.onrender.com/api/story-analysis");
  assert.deepEqual(JSON.parse(service.requests[2].body), { mode: "openai", input });
});
