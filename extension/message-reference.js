const StoryMessageReference = (() => {
  function create({ session, navigation, storage, onRevealed, showPreview }) {
    let latest = 0;
    const current = (request) => request === latest && session.active();

    async function open(messageId) {
      if (!session.active()) return;
      const request = ++latest;
      navigation?.clear();
      showPreview(messageId, null);
      if (navigation?.reveal(messageId)) {
        onRevealed();
        return;
      }

      showPreview(messageId, { status: "loading" });
      const key = "message:" + (session.storageRoomId ?? session.roomId) + ":" + messageId;
      try {
        const saved = (await storage.get(key))[key];
        if (!current(request)) return;
        if (saved?.id === messageId && saved.contentId === session.contentId && typeof saved.text === "string") {
          showPreview(messageId, { status: "saved", speaker: saved.speaker, text: saved.text });
        } else {
          showPreview(messageId, { status: "missing" });
        }
      } catch {
        if (current(request)) showPreview(messageId, { status: "missing" });
      }
    }

    function recent() {
      if (!session.active()) return false;
      ++latest;
      navigation?.clear();
      showPreview(null, null);
      return Boolean(navigation?.recent());
    }

    session.onDispose(() => { latest++; });
    return { open, recent };
  }

  return { create };
})();
if (typeof module !== "undefined") module.exports = StoryMessageReference;
