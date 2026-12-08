importScripts("archive-room.js");

const localEndpoint = "http://127.0.0.1:8000/api/story-analysis";
const renderEndpoint = "https://storyarchive.onrender.com/api/story-analysis";

async function fetchAnalysis(endpoint, options, timeout, remote) {
  let response;
  try {
    response = await fetch(endpoint, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    if (error.name === "TimeoutError") throw error;
    throw new Error(remote ? "Render 분석 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."
      : "로컬 분석 서버에 연결할 수 없습니다. 서버를 실행한 뒤 다시 시도해 주세요.");
  }
  if (remote && response.status === 401) {
    throw new Error("평가용 접근 코드가 잘못되었거나 만료·폐기되었습니다. 분석 설정에서 코드를 확인해 주세요.");
  }
  if (remote && response.status === 429) {
    throw new Error("분석 횟수 한도에 도달했거나 다른 분석이 진행 중입니다.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "분석 서버 요청에 실패했습니다.");
  if (!data) throw new Error("분석 서버의 응답을 읽을 수 없습니다.");
  return data;
}

async function analyzeDirect(input, room, allowOpenAI) {
  const { analysisServer } = await chrome.storage.local.get("analysisServer");
  const remote = room.evaluation === true || analysisServer !== "local";
  const endpoint = remote ? renderEndpoint : localEndpoint;
  const headers = { "X-StoryArchive": "direct" };
  if (remote) {
    const { analysisAccessCode } = await chrome.storage.session.get("analysisAccessCode");
    if (!/^[A-Za-z0-9_-]{32}$/.test(analysisAccessCode ?? "")) {
      throw new Error("분석 설정에서 평가용 접근 코드를 저장해 주세요.");
    }
    headers.Authorization = "Bearer " + analysisAccessCode;
  }
  const catalog = await fetchAnalysis(endpoint, { headers }, 5000, remote);
  if (remote && catalog.mode === "openai") {
    if (!room.evaluation && room.source !== "https://zeta-ai.io") {
      throw new Error("이 페이지에서는 Render Mock 모드만 지원합니다. 실제 AI는 지원되는 제타 대화방이나 확장 평가 페이지에서 이용해 주세요.");
    }
    if (allowOpenAI !== true) throw new Error("OpenAI 전송 안내를 확인하고 동의한 뒤 다시 눌러 주세요.");
  }
  if (!["mock", "openai"].includes(catalog.mode)) throw new Error("분석 서버 모드를 확인할 수 없습니다.");
  return fetchAnalysis(endpoint, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: catalog.mode, input })
  }, 24000, remote);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.url) return;
  const room = StoryArchiveRoom.identify(sender.url);
  if (!room) return;
  if (message?.type === "story-archive:analysis-options") {
    void chrome.runtime.openOptionsPage().then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (message?.type !== "story-archive:direct-analysis") return;
  void analyzeDirect(message.input, room, message.allowOpenAI).then(
    (data) => reply({ data }),
    (error) => reply({ error: error.name === "TimeoutError" ? "분석 요청 시간이 초과되었습니다." : error.message })
  );
  return true;
});
