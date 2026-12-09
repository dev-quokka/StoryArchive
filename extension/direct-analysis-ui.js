const StoryDirectAnalysis = (() => {
  function bind(session, root) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "스토리 분석";
    const label = document.createElement("label");
    label.textContent = "분석할 스토리";
    const input = document.createElement("textarea");
    input.placeholder = "분석할 가상 스토리를 붙여넣어 주세요.";
    input.maxLength = 2000;
    input.rows = 3;
    label.append(input);
    const notice = document.createElement("p");
    notice.textContent = "가상 스토리와 도감 정보를 선택한 분석 서버로 보냅니다. 실제 AI 모드에서는 OpenAI로 전송됩니다. 개인정보는 제외해 주세요.";
    let allowOpenAI = false;
    const canConsent = session.evaluation === true || session.source === "https://zeta-ai.io";
    const consent = document.createElement("input");
    consent.type = "checkbox";
    const consentLabel = document.createElement("label");
    consentLabel.className = "story-analysis-consent";
    consentLabel.append(consent, "OpenAI 데이터 전송에 동의합니다.");
    consent.addEventListener("click", (event) => {
      if (event.isTrusted && session.active()) allowOpenAI = consent.checked;
    }, { signal: session.signal });
    const button = document.createElement("button");
    button.type = "button";
    button.id = "analyze-room";
    button.textContent = "도감 업데이트";
    const settings = document.createElement("button");
    settings.type = "button";
    settings.textContent = "분석 설정";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    settings.addEventListener("click", async (event) => {
      if (!event.isTrusted || !session.active()) return;
      try {
        const reply = await chrome.runtime.sendMessage({ type: "story-archive:analysis-options" });
        if (reply?.ok) return;
      } catch {
        // The extension may have been reloaded while the panel was open.
      }
      if (session.active()) status.textContent = "확장 프로그램의 옵션 메뉴에서 분석 설정을 열어 주세요.";
    }, { signal: session.signal });
    const fields = document.createElement("div");
    fields.className = "story-analysis-fields";
    fields.append(label, notice);
    if (canConsent) {
      notice.textContent = "입력한 가상 스토리와 도감의 인물·장소·위치 정보가 OpenAI로 전송됩니다. 개인정보를 제외해 주세요.";
      fields.append(consentLabel);
    }
    const actions = document.createElement("div");
    actions.className = "story-analysis-actions";
    actions.append(button, settings);
    fields.append(actions, status);
    details.append(summary, fields);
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
      consent.disabled = true;
      status.textContent = "분석 중";
      delete status.dataset.kind;
      try {
        const outcome = await StoryRoomArchive.runDirect({
          ...submission, roomId: session.storageRoomId, contentId: session.contentId,
          storage: chrome.storage.local, locks: navigator.locks,
          async request(payload) {
            if (!session.active()) throw new Error("분석할 대화방이 변경되었습니다.");
            const reply = await chrome.runtime.sendMessage({
              type: "story-archive:direct-analysis", input: payload,
              allowOpenAI: canConsent && allowOpenAI
            });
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
        status.dataset.kind = "success";
      } catch (error) {
        if (session.active()) {
          status.textContent = "분석 실패 · " + error.message;
          status.dataset.kind = "error";
        }
      } finally {
        busy = button.disabled = input.readOnly = false;
        consent.disabled = false;
      }
    }, { signal: session.signal });
  }
  return { bind };
})();
