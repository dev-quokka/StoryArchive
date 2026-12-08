const StoryArchiveRoom = (() => {
  const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
  const targetPath = new RegExp("^/ko/rooms/(" + uuid + ")/?$", "i");
  const roomIdPattern = new RegExp("^" + uuid + "$", "i");
  const evaluationOrigin = "https://storyarchive.onrender.com";

  function isEvaluation(url) {
    return url.origin === evaluationOrigin && url.pathname === "/extension-demo";
  }

  function supports(href) {
    const url = new URL(href);
    const { origin, pathname } = url;
    return isEvaluation(url) || origin === "https://zeta-ai.io" ||
      (origin === "http://127.0.0.1:8000" && ["/index.html", "/room.html"].includes(pathname));
  }

  function identify(href) {
    const url = new URL(href);
    const { origin, pathname, searchParams } = url;
    if (isEvaluation(url)) {
      return { source: origin, roomId: "extension-demo", contentId: "story-archive", evaluation: true };
    }
    let roomId;
    if (origin === "https://zeta-ai.io") roomId = targetPath.exec(pathname)?.[1];
    if (origin === "http://127.0.0.1:8000" && pathname === "/room.html") {
      const ids = searchParams.getAll("roomId");
      if (ids.length === 1) [roomId] = ids;
    }
    if (!roomId || !roomIdPattern.test(roomId)) return;
    return { source: origin, roomId: roomId.toLowerCase(), contentId: "story-archive" };
  }

  function snapshot(href, doc) {
    const room = identify(href);
    if (!room || !doc.body) return { type: "other" };
    return { ...room, type: "room", floating: true, controls: doc.body, panelRoot: doc.body,
      storageRoomId: StoryAdapters.storageRoomId(room) };
  }

  return { identify, snapshot, supports };
})();
if (typeof module !== "undefined") module.exports = StoryArchiveRoom;
