const StoryDirectAnalysis = (() => {
  const maxInputLength = 2000;

  function watchSelection(session) {
    const archiveUi = "#story-archive-panel, .story-archive-toolbar, .story-archive-backdrop";
    const inArchive = (node) => (node instanceof Element ? node : node?.parentElement)?.closest(archiveUi);
    const { signal } = session;
    let start;
    let selected = "";

    document.addEventListener("pointerdown", (event) => {
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || inArchive(event.target)) return;
      selected = "";
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }, { signal, capture: true });
    document.addEventListener("pointerup", (event) => {
      if (!event.isTrusted || start?.id !== event.pointerId) return;
      const moved = start.x !== event.clientX || start.y !== event.clientY;
      start = undefined;
      if (!moved || !session.active() || inArchive(event.target)) return;
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || inArchive(selection.anchorNode) || inArchive(selection.focusNode)) return;
      // Keep the selected text while opening the panel or focusing its controls.
      selected = selection.toString().trim().slice(0, maxInputLength + 1);
    }, { signal, capture: true });
    document.addEventListener("pointercancel", (event) => {
      if (event.isTrusted && start?.id === event.pointerId) start = undefined;
    }, { signal, capture: true });
    return () => selected;
  }

  function bind(session, root) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "스토리 분석";
    const label = document.createElement("label");
    label.textContent = "직접 작성한 스토리";
    const input = document.createElement("textarea");
    input.maxLength = maxInputLength;
    input.rows = 3;
    label.append(input);
    const notice = document.createElement("p");
    notice.textContent = "비민감한 내용을 입력해 주세요. 실제 AI 모드에서는 입력과 도감의 이름·위치 정보를 OpenAI에 보냅니다.";
    const button = document.createElement("button");
    button.type = "button";
    button.id = "analyze-room";
    button.textContent = "도감 업데이트";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const importSelection = document.createElement("button");
    importSelection.type = "button";
    importSelection.textContent = "선택 내용 가져오기";
    const undoImport = document.createElement("button");
    undoImport.type = "button";
    undoImport.textContent = "가져오기 취소";
    undoImport.hidden = true;
    const canImport = session.source === "http://127.0.0.1:8000";
    details.append(summary, label);
    if (canImport) {
      const selectionActions = document.createElement("div");
      selectionActions.className = "story-selection-actions";
      selectionActions.append(importSelection, undoImport);
      details.append(selectionActions);
    }
    details.append(notice, button, status);
    root.append(details);
    root.hidden = false;

    let submission;
    let busy = false;
    let draft = "";
    let draftBeforeImport;
    if (canImport) {
      const getSelection = watchSelection(session);
      importSelection.addEventListener("click", (event) => {
        if (!event.isTrusted || !session.active() || busy) return;
        const selected = getSelection();
        if (!selected || selected.length > maxInputLength) {
          status.textContent = selected ? "선택한 내용이 2,000자를 초과합니다. 범위를 줄여 주세요."
            : "페이지에서 가상 스토리 텍스트를 드래그하여 선택해 주세요.";
          return;
        }
        draftBeforeImport ??= draft;
        input.value = draft = selected;
        undoImport.hidden = false;
        status.textContent = "선택 내용을 가져왔습니다.";
        input.focus();
      }, { signal: session.signal });
      undoImport.addEventListener("click", (event) => {
        if (!event.isTrusted || !session.active() || busy || draftBeforeImport === undefined) return;
        input.value = draft = draftBeforeImport;
        draftBeforeImport = undefined;
        undoImport.hidden = true;
        status.textContent = "가져오기를 취소했습니다.";
        input.focus();
      }, { signal: session.signal });
    }
    input.addEventListener("input", (event) => {
      if (event.isTrusted) draft = input.value;
    }, { signal: session.signal });
    button.addEventListener("click", async (event) => {
      if (!event.isTrusted || !session.active() || busy) return;
      const text = draft.trim();
      if (!text || text.length > maxInputLength) {
        status.textContent = "스토리 내용을 1~2,000자로 입력해 주세요.";
        input.focus();
        return;
      }
      if (submission?.text !== text) submission = { text, id: crypto.randomUUID() };
      busy = button.disabled = input.readOnly = true;
      importSelection.disabled = undoImport.disabled = true;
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
        draftBeforeImport = undefined;
        undoImport.hidden = true;
        submission = undefined;
        const mode = outcome.mode === "mock" ? "모의 분석" : "AI 분석";
        status.textContent = mode + " 완료 · 신규 인물 " + outcome.characters + " · 신규 장소 " + outcome.locations;
      } catch (error) {
        if (session.active()) status.textContent = "분석 실패 · " + error.message;
      } finally {
        busy = button.disabled = input.readOnly = false;
        importSelection.disabled = undoImport.disabled = false;
      }
    }, { signal: session.signal });
  }
  return { bind };
})();
