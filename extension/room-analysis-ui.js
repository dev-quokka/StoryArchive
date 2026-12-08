const StoryRoomAnalysisUI = (() => {
  function createFooter() {
    const root = document.createElement("footer");
    root.className = "story-archive-update";
    const counts = document.createElement("p");
    counts.id = "room-analysis-counts";
    const status = document.createElement("p");
    status.id = "room-analysis-status";
    status.setAttribute("role", "status");
    const button = document.createElement("button");
    button.id = "analyze-room";
    button.textContent = "도감 업데이트";
    button.type = "button";
    button.disabled = true;
    root.append(counts, status, button);
    return root;
  }

  async function initialize(session, root) {
    const button = root.querySelector("#analyze-room");
    const status = root.querySelector("#room-analysis-status");
    const counts = root.querySelector("#room-analysis-counts");
    if (!button || !status || !counts) return;
    const { storageRoomId: roomId, contentId } = session;
    button.disabled = true;
    counts.textContent = "";
    status.textContent = "";
    const key = "room-analysis:" + roomId;

    const storage = chrome.storage.local;
    let mode;
    let pendingCount = 0;
    let running = false;
    let requesting = false;

    function updateButton() {
      if (session.mockOnly) button.textContent = "도감 업데이트 (" + pendingCount + ")";
      button.disabled = !mode || pendingCount === 0 || running || requesting;
      button.setAttribute("aria-busy", String(running || requesting));
    }
    let timer;
    let refreshNumber = 0;

    async function refresh() {
      if (!session.active()) return;
      const number = ++refreshNumber;
      clearTimeout(timer);
      try {
        const records = await storage.get(null);
        if (!session.active() || number !== refreshNumber) return;
        const current = StoryRoomArchive.state(contentId, records[key]);
        const pending = StoryRoomArchive.selectMessages(records, roomId, contentId, current);
        const active = current.run?.status === "running" && current.run.until > Date.now();
        const pendingIds = new Set(pending.map(({ id }) => id));
        const batch = current.run?.ids.filter((id) => pendingIds.has(id)).length ?? 0;
        running = active;
        const remaining = pending.length - (active ? batch : 0);
        pendingCount = session.mockOnly ? remaining : pending.length;
        updateButton();
        counts.textContent = "미분석 " + remaining +
          " · 분석 중 " + (active ? batch : 0) + " · 완료 " + current.completed.length +
          " · 실패 " + (active ? 0 : batch);
        if (active) timer = setTimeout(refresh, current.run.until - Date.now() + 10);
      } catch {
        if (session.active()) {
          pendingCount = 0;
          updateButton();
          counts.textContent = "분석 상태를 불러오지 못했습니다.";
        }
      }
    }

    const onChanged = (changes, area) => {
      if (area === "local" && Object.keys(changes).some((changed) =>
        changed === key || changed.startsWith("message:" + roomId + ":"))) void refresh();
    };
    session.subscribe(chrome.storage.onChanged, onChanged);
    session.onDispose(() => clearTimeout(timer));
    void refresh();
    try {
      const catalog = await StoryAnalysisClient.catalog(session.signal);
      if (!session.active()) return;
      if (session.mockOnly && catalog.mode !== "mock") {
        status.textContent = "이 테스트 방에서는 모의 분석만 사용할 수 있습니다.";
        return;
      }
      if (!["mock", "openai"].includes(catalog.mode)) throw new Error();
      mode = catalog.mode;
      status.textContent = mode === "mock"
        ? "모의 분석 모드"
        : "실제 AI 모드 · 버튼을 누르면 미분석 메시지와 도감 이름 목록을 OpenAI에 전송합니다.";
      updateButton();
    } catch {
      if (session.active()) status.textContent = "분석 서버에 연결하지 못했습니다.";
      return;
    }

    button.addEventListener("click", async () => {
      if (!session.active() || button.disabled) return;
      requesting = true;
      updateButton();
      status.textContent = "분석 요청 확인 중";
      try {
        const outcome = await StoryRoomArchive.run({
          roomId, contentId, mode, storage, locks: navigator.locks,
          request: async (body) => {
            if (!session.contextAlive()) throw new Error("확장 프로그램 연결이 종료되었습니다.");
            if (session.active()) status.textContent = "분석 중";
            const result = await StoryAnalysisClient.request(body);
            if (!session.contextAlive()) throw new Error("확장 프로그램 연결이 종료되었습니다.");
            return result;
          }
        });
        if (!session.active()) return;
        if (outcome.status === "busy") status.textContent = "이미 분석 중입니다. 잠시 후 다시 확인해 주세요.";
        if (outcome.status === "empty") status.textContent = "분석할 완료 메시지가 없습니다.";
        if (outcome.status === "done") {
          const label = mode === "mock" ? "모의 분석" : "실제 AI 분석";
          status.textContent = label + " 완료 · 메시지 " + outcome.count +
            " · 신규 인물 " + outcome.characters + " · 신규 장소 " + outcome.locations;
        }
      } catch (error) {
        if (session.active()) status.textContent = "분석 실패 · " + (error.name === "TimeoutError" ? "요청 시간 초과" : error.message);
      } finally {
        if (session.active()) {
          requesting = false;
          void refresh();
        }
      }
    }, { signal: session.signal });
  }
  return { createFooter, initialize };
})();
