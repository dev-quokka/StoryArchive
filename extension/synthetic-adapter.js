const StorySyntheticAdapter = (() => {
  const adapters = typeof module !== "undefined" ? require("./adapters") : StoryAdapters;
  const origin = "http://127.0.0.1:8000";
  const source = "synthetic";

  function supports(href) {
    const url = new URL(href);
    return url.origin === origin && url.pathname === "/adapter-fixture.html";
  }

  function snapshot(href, doc) {
    if (!supports(href)) return { type: "other" };
    const route = new URL(href).hash || "#intro";
    const screen = doc.querySelector("#synthetic-app > [data-fixture-screen]");
    // A hash change can be observed before the page renders the new screen.
    if (screen?.dataset.fixtureRoute !== route) return { type: "other" };

    const { fixtureScreen, fixtureStory: contentId, fixtureThread: roomId } = screen.dataset;
    if (fixtureScreen === "intro") return { type: "intro", source, contentId };
    if (fixtureScreen !== "room" || !contentId?.trim() || !roomId?.trim()) return { type: "other" };
    const placement = adapters.headerPlacement(screen.querySelector("header"));
    return {
      type: "room", source, contentId, roomId,
      ...placement,
      panelRoot: doc.querySelector("#synthetic-archive-root"),
      chatSurface: screen,
      initial: adapters.readFixtureCast(screen)
    };
  }

  function watchPage(sync) {
    let stopped = false;
    const observer = new MutationObserver(sync);
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ["data-fixture-route", "data-fixture-screen", "data-fixture-story",
        "data-fixture-thread", "data-fixture-cast", "data-testid", "aria-label"] });
    window.addEventListener("hashchange", sync);
    window.addEventListener("pageshow", sync);
    queueMicrotask(() => { if (!stopped) sync(); });
    return () => {
      stopped = true;
      observer.disconnect();
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("pageshow", sync);
    };
  }

  return { supports, snapshot, watchPage };
})();
if (typeof module !== "undefined") module.exports = StorySyntheticAdapter;
