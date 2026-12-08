importScripts("archive-room.js");

const endpoint = "http://127.0.0.1:8000/api/story-analysis";

async function analyzeDirect(input) {
  let catalog;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error();
    catalog = await response.json();
    if (!["mock", "openai"].includes(catalog.mode)) throw new Error();
  } catch {
    throw new Error("분석 서버에 연결할 수 없습니다. 서버를 실행한 뒤 다시 시도해 주세요.");
  }
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-StoryArchive": "direct" },
    body: JSON.stringify({ mode: catalog.mode, input }),
    signal: AbortSignal.timeout(24000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "분석 요청에 실패했습니다.");
  return data;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "story-archive:direct-analysis" || sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 || !sender.url || !StoryArchiveRoom.identify(sender.url)) return;
  void analyzeDirect(message.input).then(
    (data) => reply({ data }),
    (error) => reply({ error: error.name === "TimeoutError" ? "분석 요청 시간이 초과되었습니다." : error.message })
  );
  return true;
});
