const StoryRoomInitial = (() => {
  const editsApi = typeof module !== "undefined" ? require("./room-edits") : StoryRoomEdits;

  async function ensure(room, initial, storage, locks) {
    const { roomId, contentId } = room;
    const key = "room:" + roomId;
    const analysisKey = "room-analysis:" + roomId;
    const editKey = editsApi.key(roomId);
    return locks.request(editsApi.lockName(roomId), {}, async () => {
      const records = await storage.get([key, analysisKey, editKey]);
      const existing = records[key];
      if (existing && existing.contentId !== contentId) {
        throw new Error("이미 다른 콘텐츠에 연결된 대화방 ID입니다.");
      }
      // A legacy record already represents acquired creator data, including an empty list.
      if (existing && existing.initialStatus !== "unavailable") return existing;
      if (existing && initial.status !== "available") return existing;
      const archive = existing ?? { contentId, characters: [], initialStatus: "unavailable" };
      if (initial.status !== "available") {
        await storage.set({ [key]: archive });
        return archive;
      }

      const analysis = records[analysisKey]?.contentId === contentId ? records[analysisKey] : null;
      const edits = records[editKey]?.contentId === contentId ? records[editKey] : null;
      const rows = editsApi.entries("characters", archive, analysis, edits);
      const characters = [...archive.characters];
      const creatorLinks = [...(archive.creatorLinks ?? [])];
      const supplied = new Set();
      let unmatched = false;
      for (const entry of initial.characters) {
        const name = editsApi.normalize(entry.name);
        if (supplied.has(name)) continue;
        supplied.add(name);
        const matches = rows.filter((row) => [row.name, row.original?.name, ...(row.aliases ?? [])]
          .some((candidate) => candidate && editsApi.normalize(candidate) === name));
        if (matches.length > 1) {
          unmatched = true;
        } else if (matches.length === 1) {
          const id = matches[0].id;
          if (!id.startsWith("base:") && !creatorLinks.some((link) => link.id === id)) {
            creatorLinks.push({ ...entry, id });
          }
        } else {
          characters.push(entry);
        }
      }
      const updated = { ...archive, characters, creatorLinks,
        initialStatus: unmatched ? "unavailable" : "available" };
      await storage.set({ [key]: updated });
      return updated;
    });
  }

  return { ensure };
})();
if (typeof module !== "undefined") module.exports = StoryRoomInitial;
