const StoryRoomSession = (() => {
  const anchors = ["controls", "toolbarBefore", "panelRoot", "messages", "diagnostics", "chatSurface", "caseAnalysis"];
  const sameRoom = (first, second) => second.type === "room" && first.source === second.source &&
    first.roomId === second.roomId && first.contentId === second.contentId &&
    anchors.every((key) => first[key] === second[key]);

  function create({ read, mount, isValid = () => true, onInvalidated = () => {} }) {
    let current;
    let retired = false;

    function stop() {
      if (!current) return;
      const previous = current;
      current = undefined;
      previous.controller.abort();
    }

    function alive() {
      if (retired) return false;
      if (isValid()) return true;
      retired = true;
      stop();
      onInvalidated();
      return false;
    }

    function sync() {
      if (!alive()) return;
      const page = read();
      if (current && sameRoom(current.session, page)) {
        current.updateInitial(page.initial);
        return;
      }
      stop();
      if (page.type !== "room" || !page.controls || !page.panelRoot) return;
      const controller = new AbortController();
      const session = {
        ...page,
        signal: controller.signal,
        contextAlive: alive,
        active: () => alive() && current?.session === session && sameRoom(session, read()),
        onDispose: (callback) => controller.signal.addEventListener("abort", callback, { once: true }),
        subscribe(event, listener) {
          if (!session.active()) return;
          event.addListener(listener);
          session.onDispose(() => {
            // Chrome has already invalidated its listeners when the extension unloads.
            if (isValid()) event.removeListener(listener);
          });
        }
      };
      current = { session, controller };
      current.updateInitial = mount(session);
      current.updateInitial(page.initial);
    }

    return { sync, stop, alive };
  }

  return { create };
})();
if (typeof module !== "undefined") module.exports = StoryRoomSession;
