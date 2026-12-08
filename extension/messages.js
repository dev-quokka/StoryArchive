const StoryMessages = (() => {
  async function watchMessages(session, watchSource) {
    const { messages: source, diagnostics: view, storageRoomId: roomId, contentId } = session;
    if (!source) return;

    const log = "[Story Archive]";
    const prefix = `message:${roomId}:`;
    let afterOrder = 0;
    const detected = new Map();
    const saved = new Map();
    const inFlight = new Set();
    const handled = new WeakSet();
    const streaming = new WeakSet();

    const title = document.createElement("h2");
    title.textContent = "메시지 감지 테스트";
    const counts = document.createElement("p");
    counts.setAttribute("role", "status");
    const status = document.createElement("p");
    status.textContent = "메시지 저장소 확인 중";
    const list = document.createElement("ol");
    const root = document.createElement("div");
    root.append(title, counts, status, list);
    view?.append(root);
    session.onDispose(() => root.remove());

    function render() {
      if (!session.active()) return;
      counts.textContent = `감지 ${detected.size}개 · 저장 ${saved.size}개`;
      const messages = new Map([...detected, ...saved]);
      const ordered = [...messages.values()].sort((a, b) => a.order - b.order);
      list.replaceChildren(...ordered.map((message) => {
        const item = document.createElement("li");
        const role = message.role === "user" ? "사용자" : "등장인물";
        const state = saved.has(message.id) ? "저장됨" : "저장 대기";
        item.textContent = `#${message.order} [${role}] ${message.speaker} · ${message.text} (${state}, ID ${message.id})`;
        return item;
      }));
    }

    function receiveSaved(key, message) {
      if (key.startsWith(prefix) && message?.contentId === contentId) {
        saved.set(message.id, message);
      }
    }

    async function save(message, node) {
      inFlight.add(message.id);
      handled.add(node);
      try {
        const key = prefix + message.id;
        // Serialize the check and write for the same message across room tabs.
        await navigator.locks.request(`story-archive:${key}`, async () => {
          if (!session.active()) return;
          const existing = (await chrome.storage.local.get(key))[key];
          if (!session.active()) return;
          if (existing) {
            receiveSaved(key, existing);
            console.info(log, "중복 메시지 저장 생략", { roomId, id: message.id });
            return;
          }
          await chrome.storage.local.set({ [key]: message });
          saved.set(message.id, message);
          console.info(log, "메시지 저장 완료", { roomId, id: message.id, order: message.order });
        });
        status.textContent = "";
      } catch (error) {
        handled.delete(node);
        if (!session.active()) return;
        status.textContent = "메시지 저장에 실패했습니다. 채팅이 변경되면 다시 시도합니다.";
        console.error(log, "메시지 저장 실패", error);
      } finally {
        inFlight.delete(message.id);
        render();
      }
    }

    function consume(data, node) {
      if (!session.active() || handled.has(node)) return;
      const { id, state, message } = data;
      if (state === "streaming" && !streaming.has(node)) {
        streaming.add(node);
        console.info(log, "스트리밍 메시지 완성 대기", { roomId, id });
      }
      if (state !== "complete" || message.order <= afterOrder) return;
      if (!detected.has(id)) {
        detected.set(id, message);
        console.info(log, "완성 메시지 감지", { roomId, ...message });
      }
      if (saved.has(id) || inFlight.has(id)) {
        if (saved.has(id)) handled.add(node);
        console.info(log, "중복 메시지 저장 생략", { roomId, id });
      } else {
        void save(detected.get(id), node);
      }
      render();
    }

    render();
    try {
      const archiveKey = `room:${roomId}`;
      const archive = (await chrome.storage.local.get(archiveKey))[archiveKey];
      if (!session.active()) return;
      if (archive?.contentId !== contentId) {
        status.textContent = "도감이 등록된 대화방에서 메시지를 저장할 수 있습니다.";
        return;
      }

      if (session.mockOnly) {
        const key = "message-start:" + roomId;
        afterOrder = await navigator.locks.request("story-archive:" + key, async () => {
          const storage = chrome.storage.local;
          const savedOrder = (await storage.get(key))[key];
          if (Number.isSafeInteger(savedOrder) && savedOrder >= 0) return savedOrder;
          if (!session.active()) return Infinity;
          await storage.set({ [key]: session.activationOrder });
          return session.activationOrder;
        });
        if (!session.active()) return;
      }

      const onChanged = (changes, area) => {
        if (area !== "local") return;
        let updated = false;
        for (const [key, { oldValue, newValue }] of Object.entries(changes)) {
          if (!key.startsWith(prefix)) continue;
          if (newValue) receiveSaved(key, newValue);
          else if (oldValue) saved.delete(oldValue.id);
          updated = true;
        }
        if (updated) render();
      };
      session.subscribe(chrome.storage.onChanged, onChanged);
      const records = await chrome.storage.local.get(null);
      if (!session.active()) return;
      for (const [key, message] of Object.entries(records)) receiveSaved(key, message);
      status.textContent = "";
      render();

      session.onDispose(watchSource(source, contentId, consume));
    } catch (error) {
      if (!session.active()) return;
      status.textContent = "메시지 저장소를 불러오지 못했습니다.";
      console.error(log, "메시지 감지 초기화 실패", error);
    }
  }
  return { watchMessages };
})();
