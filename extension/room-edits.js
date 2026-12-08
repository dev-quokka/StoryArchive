const StoryRoomEdits = (() => {
  const normalize = (name) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  const key = (roomId) => "room-edits:" + roomId;
  const lockName = (roomId) => "story-archive:archive-write:" + roomId;

  function entries(kind, archive, analysis, edits) {
    const base = kind === "characters" ? archive.characters : [];
    const initial = (kind === "characters" ? analysis?.characters : analysis?.locations) ?? [];
    const originals = [
      ...base.map((entry, index) => ({ ...entry, id: "base:" + index, source: "creator" })),
      ...initial.map((entry, index) => ({ ...entry, id: "ai:" + index, source: "ai" }))
    ];
    const changes = edits?.[kind]?.changes ?? [];
    const byId = new Map(changes.map((entry) => [entry.id, entry]));
    const rows = originals.map((original) => {
      const change = byId.get(original.id);
      return change ? { ...original, ...change, original } : original;
    });
    rows.push(...changes.filter(({ id }) => id.startsWith("manual:"))
      .map((entry) => ({ ...entry, source: "manual" })));
    if (kind !== "characters" || !archive.creatorLinks?.length) return rows;
    const links = new Map(archive.creatorLinks.map((entry) => [entry.id, entry]));
    return rows.map((row) => {
      const original = links.get(row.id);
      return original ? { ...row, source: "creator", original } : row;
    });
  }

  function view(kind, archive, analysis, edits) {
    return entries(kind, archive, analysis, edits).filter(({ hidden }) => !hidden);
  }

  function knownNames(kind, archive, analysis, edits) {
    const names = entries(kind, archive, analysis, edits).flatMap((entry) => [
      ...(entry.hidden ? [] : [entry.name]), ...(entry.aliases ?? []),
      ...(entry.original ? [entry.original.name] : [])
    ]);
    return [...new Set([...names, ...(edits?.[kind]?.blocked ?? [])])];
  }

  async function save({ roomId, contentId, kind, operation, entry, storage, locks, recordTimeline = false }) {
    if (!["characters", "locations"].includes(kind) || !["add", "edit", "delete"].includes(operation)) {
      throw new Error("도감 편집 요청이 올바르지 않습니다.");
    }

    const editKey = key(roomId);
    const archiveKey = "room:" + roomId;
    const analysisKey = "room-analysis:" + roomId;
    return locks.request(lockName(roomId), {}, async () => {
      const records = await storage.get([archiveKey, analysisKey, editKey]);
      const archive = records[archiveKey];
      if (archive?.contentId !== contentId || !Array.isArray(archive.characters)) {
        throw new Error("초기 도감이 등록된 대화방을 열어 주세요.");
      }
      const analysis = records[analysisKey]?.contentId === contentId ? records[analysisKey] : null;
      const edits = records[editKey]?.contentId === contentId ? records[editKey] : { contentId };
      const current = edits[kind] ?? { changes: [], blocked: [] };
      const rows = entries(kind, archive, analysis, edits);
      const target = rows.find(({ id, hidden }) => id === entry.id && !hidden);
      if (operation !== "add" && (!target ||
          target.name !== entry.previousName || target.description !== entry.previousDescription)) {
        throw new Error("항목이 변경되었습니다. 최신 목록에서 다시 선택해 주세요.");
      }

      const blocked = new Set(current.blocked);
      let change;
      if (operation === "delete") {
        const aliases = target.aliases ?? [];
        for (const name of [target.name, ...aliases]) blocked.add(normalize(name));
        change = { id: target.id, name: target.name, description: target.description, aliases, hidden: true };
      } else {
        const name = entry.name?.trim();
        const description = entry.description?.trim() ?? "";
        if (!name || name.length > 120 || description.length > 500) {
          throw new Error("이름을 1~120자, 설명을 500자 이내로 입력해 주세요.");
        }
        const normalized = normalize(name);
        if (rows.some((row) => !row.hidden && row.id !== target?.id && normalize(row.name) === normalized)) {
          throw new Error("같은 이름이 이미 등록되어 있습니다.");
        }

        const previous = target ?? rows.find((row) => row.hidden && normalize(row.name) === normalized);
        const aliases = new Set(previous?.aliases ?? []);
        if (previous && normalize(previous.name) !== normalized) aliases.add(previous.name);
        if (operation === "add") blocked.delete(normalized);
        change = { id: previous?.id ?? "manual:" + crypto.randomUUID(), name, description,
          aliases: [...aliases], hidden: false };
      }

      const changes = current.changes.filter(({ id }) => id !== change.id);
      changes.push(change);
      const nextEdits = { ...edits, [kind]: { changes, blocked: [...blocked] } };
      const writes = { [editKey]: nextEdits };
      const placeId = kind === "characters" && operation !== "delete" ? entry.placeId : "";
      if ((recordTimeline && operation === "add") || placeId) {
        const timeline = typeof module !== "undefined" ? require("./room-timeline") : StoryRoomTimeline;
        const state = analysis ?? { contentId, characters: [], locations: [], completed: [], run: null };
        const positions = { ...state.positions };
        const message = { id: crypto.randomUUID(), order: timeline.nextOrder(state) };
        if (placeId && !view("locations", archive, state, edits).some((place) => place.id === placeId)) {
          throw new Error("장소가 삭제되었습니다. 장소를 다시 선택해 주세요.");
        }
        const previous = positions[change.id];
        if (placeId && (previous?.confirmed?.placeId !== placeId || previous.status !== "UPDATED")) {
          positions[change.id] = { status: "UPDATED", order: message.order, messageId: message.id,
            confirmed: { placeId, order: message.order, messageId: message.id } };
        }
        const next = { ...state, positions, lastOrder: message.order };
        const additions = operation === "add"
          ? [[kind === "characters" ? "character_added" : "location_added", [{ ...change, messageIndex: 0 }]]]
          : [];
        next.timeline = timeline.append({ roomId, current: state, next, archive, edits: nextEdits,
          messages: [message], additions, createdAt: Date.now() });
        writes[analysisKey] = next;
      }
      await storage.set(writes);
    });
  }

  return { key, lockName, normalize, entries, view, knownNames, save };
})();
if (typeof module !== "undefined") module.exports = StoryRoomEdits;
