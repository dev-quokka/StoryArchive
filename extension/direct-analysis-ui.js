const StoryDirectAnalysis = (() => {
  function bind(session, root) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "스토리 분석";
    const label = document.createElement("label");
    label.textContent = "분석할 스토리";
    const input = document.createElement("textarea");
    input.placeholder = "분석할 가상 스토리를 붙여넣고 도감 업데이트를 눌러 주세요.";
    input.maxLength = 2000;
    input.rows = 3;
    label.append(input);
    const notice = document.createElement("p");
    notice.textContent = "입력 내용을 OpenAI로 전송하여 인물·장소·위치 정보를 도감에 반영합니다. 개인정보는 제외해 주세요.";
    const button = document.createElement("button");
    button.type = "button";
    button.id = "analyze-room";
    button.textContent = "도감 업데이트";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    details.append(summary, label, notice, button, status);
    root.append(details);
    root.hidden = false;

    let submission;
    let busy = false;
    let draft = "";
    input.addEventListener("input", (event) => {
      if (event.isTrusted) draft = input.value;
    }, { signal: session.signal });
    button.addEventListener("click", async (event) => {
      if (!event.isTrusted || !session.active() || busy) return;
      const text = draft.trim();
      if (!text || text.length > 2000) {
        status.textContent = "스토리 내용을 1~2,000자로 입력해 주세요.";
        input.focus();
        return;
      }
      if (submission?.text !== text) submission = { text, id: crypto.randomUUID() };
      busy = button.disabled = input.readOnly = true;
      status.textContent = "분석 중";
      try {
        const outcome = await StoryRoomArchive.runDirect({
          ...submission, roomId: session.storageRoomId, contentId: session.contentId,
          storage: chrome.storage.local, locks: navigator.locks,
          async request(payload) {
            if (!session.active()) throw new Error("분석할 대화방이 변경되었습니다.");
            const reply = await chrome.runtime.sendMessage({ type: "story-archive:direct-analysis", input: payload });
            if (!reply?.data) throw new Error(reply?.error || "분석 서버의 응답을 받지 못했습니다.");
            return reply.data;
          }
        });
        if (!session.active()) return;
        if (outcome.status === "busy") {
          status.textContent = "이 대화방에서 이미 분석 중입니다. 잠시 후 다시 시도해 주세요.";
          return;
        }
        input.value = "";
        draft = "";
        submission = undefined;
        const mode = outcome.mode === "mock" ? "모의 분석" : "AI 분석";
        status.textContent = mode + " 완료 · 신규 인물 " + outcome.characters + " · 신규 장소 " + outcome.locations;
      } catch (error) {
        if (session.active()) status.textContent = "분석 실패 · " + error.message;
      } finally {
        busy = button.disabled = input.readOnly = false;
      }
    }, { signal: session.signal });
  }
  return { bind };
})();
