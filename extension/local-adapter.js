const StoryLocalAdapter = (() => {
  const origin = "http://127.0.0.1:8000";
  const isRoomId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

  const supports = (href) => new URL(href).origin === origin;

  function identify(href) {
    const url = new URL(href);
    if (url.origin !== origin) return { type: "other" };
    if (url.pathname === "/index.html") return { type: "intro" };
    if (url.pathname !== "/room.html") return { type: "other" };
    const roomId = url.searchParams.get("roomId");
    const contentId = url.searchParams.get("contentId");
    if (!isRoomId(roomId) || !contentId?.trim()) return { type: "other" };
    // The local namespace intentionally retains keys used by earlier PoCs.
    return { type: "room", source: "local", roomId, contentId };
  }

  function readInitial(container, contentId) {
    if (container?.dataset.contentId !== contentId || !contentId) return { status: "unavailable" };
    const characters = Array.from(container.querySelectorAll("[data-character]"), (node) => ({
      name: node.querySelector("[data-name]")?.textContent,
      description: node.querySelector("[data-description]")?.textContent
    }));
    if (characters.some(({ name, description }) => !name?.trim() || typeof description !== "string")) {
      return { status: "unavailable" };
    }
    return { status: "available", characters };
  }

  function readMessage(node, contentId) {
    const { messageId: id, role, speaker, order, state } = node.dataset;
    if (!id?.trim() || !["streaming", "complete", "cancelled"].includes(state)) return null;
    if (state !== "complete") return { id, state };
    const text = node.querySelector("[data-message-text]")?.textContent;
    const position = Number(order);
    if (!["user", "character"].includes(role) || !speaker?.trim() || !text?.trim() ||
        !Number.isSafeInteger(position) || position < 1) return null;
    return { id, state, message: { id, role, speaker, text, order: position, contentId } };
  }

  function snapshot(href, doc) {
    const page = identify(href);
    if (page.type !== "room") return page;
    return {
      ...page,
      controls: doc.querySelector("#archive-controls"),
      panelRoot: doc.body,
      messages: doc.querySelector("#chat-messages"),
      diagnostics: doc.querySelector("#message-test"),
      chatSurface: doc.querySelector("#chat-surface"),
      caseAnalysis: doc.querySelector("#analysis-test"),
      initial: readInitial(doc.querySelector("[data-initial-characters]"), page.contentId)
    };
  }

  function createMessageNavigation(session) {
    const list = session.messages;
    if (!list) return;
    const highlight = "story-archive-message-highlight";
    let marked;
    let timer;

    function clear() {
      clearTimeout(timer);
      marked?.classList.remove(highlight);
      marked = undefined;
    }

    function available(node) {
      return !node.hidden && node.getClientRects().length > 0;
    }

    function move(node) {
      if (!node || !session.active() || !available(node)) return false;
      node.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
      return true;
    }

    function discardCopiedHighlights() {
      if (marked && (!list.contains(marked) || marked.hidden)) clear();
      // A cloned message or replaced list can carry the CSS class but owns no timer.
      for (const node of list.querySelectorAll("." + highlight)) {
        if (node !== marked) node.classList.remove(highlight);
      }
    }

    discardCopiedHighlights();
    const observer = new MutationObserver(discardCopiedHighlights);
    observer.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    session.onDispose(() => { clear(); observer.disconnect(); });

    return {
      clear,
      reveal(messageId) {
        clear();
        const target = Array.from(list.children).find((node) =>
          node.dataset.messageId === messageId && node.dataset.state === "complete" && available(node));
        if (!move(target)) return false;
        marked = target;
        marked.classList.add(highlight);
        timer = setTimeout(clear, 2000);
        return true;
      },
      recent() {
        clear();
        const target = Array.from(list.children).findLast((node) => node.dataset.messageId && available(node));
        return move(target);
      }
    };
  }

  function watchMessages(node, contentId, consume) {
    const scan = () => {
      for (const item of node.querySelectorAll("[data-message-id]")) {
        const data = readMessage(item, contentId);
        if (data) consume(data, item);
      }
    };
    const observer = new MutationObserver(scan);
    observer.observe(node, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ["data-message-id", "data-role", "data-speaker", "data-order", "data-state"] });
    scan();
    return () => observer.disconnect();
  }

  function watchPage(sync) {
    let queued = false;
    let stopped = false;
    const notify = () => {
      if (queued || stopped) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (!stopped) sync();
      });
    };
    const observer = new MutationObserver(notify);
    observer.observe(document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-initial-characters", "data-content-id"] });
    window.addEventListener("popstate", notify);
    window.addEventListener("pageshow", notify);
    window.navigation?.addEventListener("currententrychange", notify);
    // Covers history API changes in browsers without the Navigation API.
    const timer = window.navigation ? null : setInterval(notify, 250);
    notify();
    return () => {
      stopped = true;
      observer.disconnect();
      window.removeEventListener("popstate", notify);
      window.removeEventListener("pageshow", notify);
      window.navigation?.removeEventListener("currententrychange", notify);
      clearInterval(timer);
    };
  }

  function startFromIntro(event, initializeRoom, alive) {
    const form = event.target;
    if (form.id !== "start-chat" || identify(location.href).type !== "intro") return;
    event.preventDefault();
    const button = form.querySelector("button");
    if (!button || button.disabled) return;
    button.disabled = true;
    const status = document.querySelector("#start-status");
    const values = new FormData(form);
    const query = new URLSearchParams({ contentId: values.get("contentId"), roomId: values.get("roomId") });
    const destination = new URL("/room.html?" + query, origin);
    const room = identify(destination.href);
    const previousUrl = location.href;
    void Promise.resolve().then(async () => {
      if (!alive()) return;
      if (room.type !== "room") throw new Error("대화방 식별 정보가 올바르지 않습니다.");
      await initializeRoom(room, readInitial(document.querySelector("#story"), room.contentId));
      if (alive() && previousUrl === location.href && form.isConnected) {
        location.assign(destination.href);
        return true;
      }
    }).catch((error) => {
      if (!alive()) return;
      console.error("[Story Archive]", "대화방 도감 저장 실패", error);
      if (status) status.textContent = "도감을 저장하지 못했습니다. 다시 시도해 주세요.";
    }).then((navigating) => {
      if (!navigating && form.isConnected) button.disabled = false;
    });
  }

  return { supports, identify, readInitial, readMessage, snapshot, createMessageNavigation, watchMessages, watchPage, startFromIntro };
})();
if (typeof module !== "undefined") module.exports = StoryLocalAdapter;
