const { fixtures } = require("./fixtures");
const { analyze, config } = require("./analyze");
const { roomFixture } = require("./room-input");

function send(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }).end(JSON.stringify(body));
}

async function analysisRoute(request, response) {
  const settings = config(process.env);
  if (request.method === "GET") {
    const cases = [...fixtures].map(([id, { label, input }]) => ({ id, label, input }));
    return send(response, 200, { mode: settings.mode, cases });
  }
  if (request.method !== "POST") return send(response, 405, { error: "지원하지 않는 요청입니다." });
  const origin = request.headers.origin ?? "";
  const direct = request.headers["x-storyarchive"] === "direct" && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
  if ((!direct && origin !== "http://127.0.0.1:8000") ||
      request.headers["content-type"] !== "application/json") {
    return send(response, 403, { error: "로컬 대화방의 JSON 요청만 허용합니다." });
  }

  let fixture;
  let requestedMode;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 24000) {
        request.resume();
        return send(response, 413, { error: "요청이 너무 큽니다." });
      }
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks));
    if (body && Object.keys(body).length === 2) {
      fixture = direct
        ? (body.input?.messages?.length === 1 ? roomFixture(body.input) : null)
        : (Object.hasOwn(body, "caseId") ? fixtures.get(body.caseId) : roomFixture(body.input));
      requestedMode = body.mode;
    }
  } catch {
    return send(response, 400, { error: "요청 JSON을 읽을 수 없습니다." });
  }
  if (!fixture) return send(response, 400, { error: "등록된 사례 또는 유효한 방 메시지를 보내 주세요." });
  if (requestedMode !== settings.mode) {
    return send(response, 409, { error: "서버 분석 모드가 바뀌었습니다. 대화방을 새로고침해 주세요." });
  }

  const start = performance.now();
  const metadata = () => ({ mode: settings.mode, elapsedMs: Math.round(performance.now() - start) });
  if (settings.mode === "openai" && !settings.model) {
    return send(response, 503, { ...metadata(), error: "서버에 OPENAI_MODEL을 설정해 주세요." });
  }
  try {
    const output = await analyze(fixture, settings);
    return send(response, 200, { ...metadata(), ...output });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return send(response, 504, { ...metadata(), error: "분석 요청 시간이 초과되었습니다." });
    }
    // Provider errors may include response text. Keep those details server-side and out of logs.
    return send(response, 502, { ...metadata(), error: "분석 서비스 요청 또는 응답 검증에 실패했습니다." });
  }
}

module.exports = { analysisRoute };
