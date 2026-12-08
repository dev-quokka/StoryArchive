const StoryFixtureChat = { mount(params, initialList) {
  const controller = new AbortController();
  const { signal } = controller;
  const roomId = params.get("roomId");
  const contentId = params.get("contentId");
  const key = `story-chat:${contentId}:${roomId}`;
  let list = initialList;
  const streamButton = document.querySelector("#mock-stream");
  const cancelStream = document.querySelector("#mock-cancel-stream");
  let cancelled = false;
  streamButton.disabled = false;
  cancelStream.disabled = true;
  const form = document.querySelector("#chat-form");
  const input = document.querySelector("#chat-input");
  const duplicate = document.querySelector("#mock-duplicate");
  const status = document.querySelector("#chat-status");
  const rendered = new Map();

  function readHistory() {
    return JSON.parse(localStorage.getItem(key)) ?? { nextOrder: 1, messages: [] };
  }

  // Serialize fixture history updates when the same room is open in two tabs.
  function updateHistory(update) {
    return navigator.locks.request(key, () => {
      const history = readHistory();
      const result = update(history);
      localStorage.setItem(key, JSON.stringify(history));
      return result;
    });
  }

  function render(message, state = "complete") {
    const following = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
    const existing = rendered.get(message.id);
    if (existing) {
      const text = existing.querySelector("[data-message-text]");
      if (text.textContent !== message.text) text.textContent = message.text;
      if (existing.dataset.state !== state) existing.dataset.state = state;
      if (following) list.scrollTop = list.scrollHeight;
      return existing;
    }

    const item = document.createElement("li");
    Object.assign(item.dataset, {
      messageId: message.id, role: message.role, speaker: message.speaker,
      order: message.order, state
    });
    const speaker = document.createElement("strong");
    speaker.textContent = `${message.speaker}: `;
    const text = document.createElement("span");
    text.dataset.messageText = "";
    text.textContent = message.text;
    item.append(speaker, text);
    const next = [...list.children].find((entry) => Number(entry.dataset.order) > message.order);
    list.insertBefore(item, next ?? null);
    rendered.set(message.id, item);
    if (following) list.scrollTop = list.scrollHeight;
    return item;
  }

  function restoreHistory() {
    const { messages } = readHistory();
    for (const message of messages) render(message);
    if (!signal.aborted) duplicate.disabled = messages.length === 0;
  }

  function reportError(error) {
    status.textContent = "테스트 대화 기록을 처리하지 못했습니다.";
    console.error("[Story Chat]", error);
  }

  async function addMessage(role, speaker, text, chunks = []) {
    const id = crypto.randomUUID();
    const message = await updateHistory((history) => {
      const entry = { id, role, speaker, text, order: history.nextOrder++ };
      if (!chunks.length) history.messages.push(entry);
      return entry;
    });

    if (chunks.length) {
      let partial = "";
      render({ ...message, text: partial }, "streaming");
      for (const chunk of chunks) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        if (cancelled) {
          render({ ...message, text: partial }, "cancelled");
          return;
        }
        partial += chunk;
        render({ ...message, text: partial }, "streaming");
      }
      await updateHistory((history) => history.messages.push(message));
    }

    render(message);
    if (!signal.aborted) duplicate.disabled = false;
    console.info("[Story Chat]", "테스트 메시지 완성", { roomId, id, order: message.order });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    addMessage("user", "사용자", text).catch(reportError);
  }, { signal });

  document.querySelector("#mock-reply").addEventListener("click", () => {
    addMessage("character", "서윤", "새로 만난 나래가 별모래 부두에서 오래된 편지를 찾았대.").catch(reportError);
  }, { signal });

  cancelStream.addEventListener("click", () => {
    cancelled = true;
    cancelStream.disabled = true;
  }, { signal });
  streamButton.addEventListener("click", async () => {
    cancelled = false;
    streamButton.disabled = true;
    cancelStream.disabled = false;
    const chunks = ["하린은 ", "유리 온실에서 ", "항해 일지의 표지를 발견했어."];
    try {
      await addMessage("character", "도현", chunks.join(""), chunks);
    } catch (error) {
      reportError(error);
    } finally {
      if (!signal.aborted) {
        streamButton.disabled = false;
        cancelStream.disabled = true;
      }
    }
  }, { signal });

  duplicate.addEventListener("click", () => {
    const completed = [...list.children].filter((entry) => entry.dataset.state === "complete");
    const last = completed.at(-1);
    if (!last) return;
    const replacement = last.cloneNode(true);
    last.replaceWith(replacement);
    rendered.set(replacement.dataset.messageId, replacement);
  }, { signal });

  function restore() {
    try {
      restoreHistory();
    } catch (error) {
      reportError(error);
    }
  }

  window.addEventListener("storage", (event) => {
    if (event.key === key) restore();
  }, { signal });
  restore();
  return {
    stop: () => controller.abort(),
    replaceList() {
      const replacement = list.cloneNode(true);
      const scrollTop = list.scrollTop;
      list.replaceWith(replacement);
      replacement.scrollTop = scrollTop;
      list = replacement;
      rendered.clear();
      for (const item of list.children) {
        if (rendered.has(item.dataset.messageId)) continue;
        rendered.set(item.dataset.messageId, item);
      }
      return list;
    }
  };
} };
