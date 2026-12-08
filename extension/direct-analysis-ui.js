const StoryDirectAnalysis = (() => {
  const maxInputLength = 2000;

  function watchSelection(session, signal = session.signal) {
    const archiveUi = "#story-archive-panel, .story-archive-toolbar, .story-archive-backdrop";
    const inArchive = (node) => (node instanceof Element ? node : node?.parentElement)?.closest(archiveUi);
    let start;
    let tracking = false;
    let selected = "";
    const diagnostics = session.source === "http://127.0.0.1:8000" &&
      new URLSearchParams(document.location?.search ?? "").get("saSelectionDebug") === "1";

    function report(event) {
      if (!diagnostics) return;
      const browserLength = document.getSelection()?.toString().length ?? 0;
      const active = !signal.aborted && session.active();
      console.info(`[SA selection] ${event} browser=${browserLength} stored=${selected.length} tracking=${tracking} active=${active}`);
    }

    function listen(type, handler, options) {
      const target = type === "pointerdown" ? window : document;
      if (!diagnostics) {
        target.addEventListener(type, handler, options);
        return;
      }
      target.addEventListener(type, (event) => {
        const wasTracking = tracking;
        if (type !== "pointermove") report(type + ".before");
        handler(event);
        if (type !== "pointermove" || tracking !== wasTracking) report(type + ".after");
      }, options);
    }

    function stopTracking() {
      start = undefined;
      tracking = false;
    }

    function reset() {
      stopTracking();
      selected = "";
    }

    function updateSelection(preserveOnEmpty = false) {
      if (!tracking || !session.active()) return;
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && !inArchive(selection.anchorNode) && !inArchive(selection.focusNode)) {
        const text = selection.toString().trim();
        if (text || !preserveOnEmpty) selected = text.slice(0, maxInputLength + 1);
        return;
      }
      if (!preserveOnEmpty) {
        if (selected && !start) stopTracking();
        selected = "";
      }
    }

    listen("pointerdown", (event) => {
      if (!event.isTrusted || !event.isPrimary || event.button !== 0) return;
      if (inArchive(event.target)) {
        // A page may already have collapsed the native range as the archive opens.
        updateSelection(true);
        stopTracking();
        return;
      }
      reset();
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }, { signal, capture: true });
    listen("pointermove", (event) => {
      if (event.isTrusted && start?.id === event.pointerId && (event.buttons & 1) &&
          (start.x !== event.clientX || start.y !== event.clientY)) tracking = true;
    }, { signal, capture: true });
    listen("pointerup", (event) => {
      if (!event.isTrusted || start?.id !== event.pointerId) return;
      if (inArchive(event.target)) return reset();
      tracking ||= start.x !== event.clientX || start.y !== event.clientY;
      updateSelection();
      start = undefined;
    }, { signal, capture: true });
    listen("selectionchange", () => updateSelection(), { signal });
    listen("focusin", (event) => {
      if (inArchive(event.target)) stopTracking();
    }, { signal, capture: true });
    listen("pointercancel", (event) => {
      if (event.isTrusted && start?.id === event.pointerId) reset();
    }, { signal, capture: true });
    signal.addEventListener("abort", () => {
      report("session-end.before");
      reset();
      report("session-end.after");
    }, { once: true });
    report("session-start");
    return () => {
      report("import");
      return selected;
    };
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
    const local = session.source === "http://127.0.0.1:8000";
    const web = session.source === "https://zeta-ai.io";
    const selectionActions = document.createElement("div");
    selectionActions.className = "story-selection-actions";
    selectionActions.hidden = !local;
    selectionActions.append(importSelection, undoImport);
    const toggleSelection = document.createElement("button");
    toggleSelection.type = "button";
    toggleSelection.textContent = "허용된 가상 스토리 선택 모드";
    toggleSelection.setAttribute("aria-pressed", "false");
    details.append(summary, label);
    if (web) {
      const selectionNotice = document.createElement("p");
      selectionNotice.textContent = "선택 및 외부 분석이 허용된 테스트방에서 개인정보 없는 가상 스토리만 가져오세요.";
      details.append(selectionNotice, toggleSelection);
    }
    if (local || web) details.append(selectionActions);
    details.append(notice, button, status);
    root.append(details);
    root.hidden = false;

    let submission;
    let busy = false;
    let draft = "";
    let draftBeforeImport;
    let getSelection = local ? watchSelection(session) : undefined;
    let selectionController;

    function restoreDraft() {
      if (draftBeforeImport === undefined) return;
      input.value = draft = draftBeforeImport;
      draftBeforeImport = undefined;
      undoImport.hidden = true;
    }

    if (web) {
      toggleSelection.addEventListener("click", (event) => {
        if (!event.isTrusted || !session.active() || busy) return;
        if (selectionController) {
          selectionController.abort();
          selectionController = undefined;
          getSelection = undefined;
          restoreDraft();
          status.textContent = "가상 스토리 선택 모드를 껐습니다.";
        } else {
          selectionController = new AbortController();
          getSelection = watchSelection(session, AbortSignal.any([session.signal, selectionController.signal]));
          status.textContent = "이 방에서 가져올 가상 스토리만 드래그해 주세요.";
        }
        selectionActions.hidden = !selectionController;
        toggleSelection.setAttribute("aria-pressed", String(Boolean(selectionController)));
      }, { signal: session.signal });
    }
    if (local || web) {
      importSelection.addEventListener("click", (event) => {
        if (!event.isTrusted || !session.active() || busy) return;
        const selected = getSelection?.();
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
        restoreDraft();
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
      importSelection.disabled = undoImport.disabled = toggleSelection.disabled = true;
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
        importSelection.disabled = undoImport.disabled = toggleSelection.disabled = false;
      }
    }, { signal: session.signal });
  }
  return { bind };
})();
