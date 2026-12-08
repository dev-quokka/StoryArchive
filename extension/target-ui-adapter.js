const StoryTargetUIAdapter = (() => {
  const adapters = typeof module !== "undefined" ? require("./adapters") : StoryAdapters;

  const localAdapter = typeof module !== "undefined" ? require("./local-adapter") : StoryLocalAdapter;

  const handoffKey = "story-archive:fixture-intro-cast";

  function create(scopes) {
    // The manifest must also allow injection at each configured test URL.
    const allowed = new Map(scopes.map(({ url, ...scope }) => [new URL(url).href, scope]));

    function scopeFor(href) {
      const exact = allowed.get(href);
      if (exact) return exact;
      const url = new URL(href);
      if (url.searchParams.getAll("fromRoom").join(",") !== "true") return;
      url.searchParams.delete("fromRoom");
      const base = allowed.get(url.href);
      if (base?.introTo) return base;
    }

    function supports(href) {
      return Boolean(scopeFor(href));
    }

    function stageIntro(href, doc, destination) {
      const scope = scopeFor(href);
      if (scope?.introTo !== destination || !scope?.introTo) return false;
      const pair = allowed.get(destination)?.initialRoom;
      const intro = doc.querySelector('#synthetic-app > [data-fixture-screen="intro"]');
      if (!pair || intro?.dataset.fixtureRoute !== new URL(href).hash ||
          intro.dataset.fixtureStory !== pair.contentId) return false;

      const initial = adapters.readFixtureCast(intro);
      try {
        const storage = doc.defaultView.sessionStorage;
        if (initial.status !== "available") {
          storage.removeItem(handoffKey);
          return false;
        }
        storage.setItem(handoffKey, JSON.stringify({ destination, ...pair, characters: initial.characters }));
        return true;
      } catch {
        return false;
      }
    }

    function readHandoff(href, doc, { contentId, roomId }) {
      let handoff;
      try {
        handoff = JSON.parse(doc.defaultView?.sessionStorage.getItem(handoffKey) ?? "null");
      } catch {
        return;
      }
      if (handoff?.destination === href && handoff.contentId === contentId && handoff.roomId === roomId &&
          Array.isArray(handoff.characters) && handoff.characters.every((entry) =>
            typeof entry?.name === "string" && entry.name.trim() && typeof entry.description === "string")) {
        return { status: "available", characters: handoff.characters };
      }
    }

    function snapshot(href, doc) {
      const scope = scopeFor(href);
      if (!scope || !doc.body) return { type: "other" };
      if (scope.introTo) return { type: "intro" };
      let chatSurface;
      if (scope.chatSurface) {
        const surfaces = doc.querySelectorAll(scope.chatSurface);
        if (surfaces.length === 1) [chatSurface] = surfaces;
      }

      const page = {
        type: "room", source: "target-ui", floating: true,
        controls: doc.body, panelRoot: doc.body, chatSurface
      };
      const expected = scope.initialRoom;
      const identity = chatSurface?.dataset;
      if (!expected || identity?.fixtureRoute !== new URL(href).hash ||
          identity.fixtureStory !== expected.contentId || identity.fixtureThread !== expected.roomId) {
        return { ...page, roomId: href, contentId: "ui-preview", uiOnly: true };
      }
      const initial = readHandoff(href, doc, expected) ?? adapters.readFixtureCast(chatSurface);
      const messages = chatSurface.querySelector("[data-fixture-message-list]");
      const lastOrder = Number(messages?.dataset?.fixtureActivationOrder);
      const mockOnly = Boolean(messages && Number.isSafeInteger(lastOrder) && lastOrder >= 0 &&
        /^\d+$/.test(messages.dataset.fixtureActivationOrder));
      return { ...page, ...expected, uiOnly: false, initial,
        ...(mockOnly ? { messages, mockOnly, activationOrder: lastOrder } : {}) };
    }

    function watchPage(sync) {
      let stopped = false;
      const notify = () => { if (!stopped) sync(); };
      const observer = new MutationObserver(notify);
      const scope = scopeFor(location.href);
      const initialEnabled = Boolean(scope?.initialRoom || scope?.introTo);
      function captureIntro(event) {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest?.("a[data-fixture-target-room]");
        if (link) stageIntro(location.href, document, link.href);
      }
      if (initialEnabled) document.addEventListener("click", captureIntro);
      observer.observe(document, { childList: true, subtree: true, attributes: true,
        characterData: initialEnabled,
        attributeFilter: initialEnabled ? ["id", "class", "data-fixture-screen", "data-fixture-route",
          "data-fixture-story", "data-fixture-thread", "data-fixture-cast"] : ["id", "data-fixture-screen"] });
      const events = ["hashchange", "popstate", "pageshow"];
      for (const event of events) window.addEventListener(event, notify);
      const navigation = window.navigation;
      navigation?.addEventListener("currententrychange", notify);
      const timer = navigation ? null : setInterval(notify, 250);
      queueMicrotask(notify);
      return () => {
        stopped = true;
        observer.disconnect();
        if (initialEnabled) document.removeEventListener("click", captureIntro);
        for (const event of events) window.removeEventListener(event, notify);
        navigation?.removeEventListener("currententrychange", notify);
        clearInterval(timer);
      };
    }

    return {
      supports, snapshot, watchPage, stageIntro, watchMessages: localAdapter.watchMessages,
      createMessageNavigation(session) {
        if (session.mockOnly && session.messages) return localAdapter.createMessageNavigation(session);
      }
    };
  }

  const fixture = "http://127.0.0.1:8000/adapter-fixture.html";
  const fixtureRoom = fixture + "#room?story=cloud-library&thread=delta&tools=pending&ui=target";
  const adapter = create([
    { url: fixture + "#intro-target", introTo: fixtureRoom },
    // Add { url: "https://approved-host.example/test-chat" } for an approved test page.
    // Add the corresponding path to content_scripts[0].matches in manifest.json.
    {
      url: fixtureRoom,
      chatSurface: '#synthetic-app > [data-fixture-screen="room"]',
      initialRoom: { contentId: "cloud-library", roomId: "delta" }
    },
    { url: "https://zeta-ai.io/ko/rooms/f6453dbf-d531-40ea-93a1-4e0580553316" }
  ]);
  return { ...adapter, create };
})();
if (typeof module !== "undefined") module.exports = StoryTargetUIAdapter;
