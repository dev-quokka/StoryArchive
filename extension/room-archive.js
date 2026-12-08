const roomEdits = typeof module !== "undefined" ? require("./room-edits") : StoryRoomEdits;

const roomPositions = typeof module !== "undefined" ? require("./room-positions") : StoryRoomPositions;

const roomTimeline = typeof module !== "undefined" ? require("./room-timeline") : StoryRoomTimeline;

const StoryRoomArchive = (() => {
  const maxMessages = 12;
  const maxRequestBytes = 24000;
  const leaseMs = 30000;
  const { normalize } = roomEdits;

  function state(contentId, stored) {
    if (stored?.contentId === contentId) return { timeline: [], ...stored };
    return { contentId, characters: [], locations: [], completed: [], run: null, timeline: [] };
  }

  function selectMessages(records, roomId, contentId, current) {
    const completed = new Set(current.completed);
    const prefix = "message:" + roomId + ":";
    return Object.entries(records)
      .filter(([key, item]) => item && key === prefix + item.id && item.contentId === contentId &&
        ["user", "character"].includes(item.role) && !completed.has(item.id))
      .map(([, item]) => item)
      .sort((first, second) => first.order - second.order);
  }

  function makeBatch(pending, archive, current, mode, edits) {
    const input = {
      knownCharacters: roomEdits.knownNames("characters", archive, current, edits),
      knownLocations: roomEdits.knownNames("locations", archive, current, edits),
      knownPositions: roomPositions.context(archive, current, edits),
      messages: []
    };
    const ids = [];
    for (const message of pending.slice(0, maxMessages)) {
      if (message.text.length > 2000) {
        if (ids.length) break;
        throw new Error("다음 메시지가 2,000자 제한을 초과합니다.");
      }
      input.messages.push({ role: message.role, speaker: message.speaker, text: message.text });
      const exceedsLimit = () => new TextEncoder().encode(JSON.stringify({ mode, input })).length > maxRequestBytes;
      while (!ids.length && input.knownPositions.length && exceedsLimit()) input.knownPositions.pop();
      if (exceedsLimit()) {
        input.messages.pop();
        if (!ids.length) throw new Error("메시지와 도감 목록이 요청 크기 제한을 초과합니다.");
        break;
      }
      ids.push(message.id);
    }
    return { input, ids };
  }

  function addEntries(existing, reservedNames, additions, messages) {
    if (!Array.isArray(additions) || !additions.every((entry) =>
      entry && typeof entry.name === "string" && entry.name.trim() && entry.name.length <= 120 &&
      typeof entry.description === "string" && entry.description.length <= 500 &&
        Number.isInteger(entry.messageIndex) && entry.messageIndex >= 0 && entry.messageIndex < messages.length)) {
      throw new Error("도감 등록에 필요한 분석 응답 형식 또는 근거 인덱스가 올바르지 않습니다.");
    }
    const known = new Set(reservedNames.map(normalize));
    const added = additions.filter(({ name }) => {
      const key = normalize(name);
      if (known.has(key)) return false;
      known.add(key);
      return true;
    }).map(({ name, description, messageIndex }, offset) => ({
      id: "ai:" + (existing.length + offset), name: name.trim(), description, messageIndex
    }));
    return { added, entries: [...existing, ...added.map(({ name, description }) => ({ name, description }))] };
  }

  function applyResult({ roomId, current, archive, edits, messages, result, createdAt, newerThan }) {
    if (!result) throw new Error("분석 응답 형식이 올바르지 않습니다.");
    const people = addEntries(current.characters,
      roomEdits.knownNames("characters", archive, current, edits), result.newCharacters, messages);
    const places = addEntries(current.locations,
      roomEdits.knownNames("locations", archive, current, edits), result.newLocations, messages);
    const next = { ...current, characters: people.entries, locations: places.entries };
    next.positions = roomPositions.merge(result.locationUpdates, messages, archive, next, edits);
    if (newerThan !== undefined) {
      for (const [id, position] of Object.entries(current.positions ?? {})) {
        if (position.order > newerThan) next.positions[id] = position;
      }
    }
    next.timeline = roomTimeline.append({
      roomId, current, next, archive, edits, messages,
      additions: [["character_added", people.added], ["location_added", places.added]], createdAt
    });
    return { next, characters: people.added.length, locations: places.added.length };
  }

  async function runDirect({ roomId, contentId, text, id, storage, locks, request }) {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 2000) throw new Error("스토리 내용을 1~2,000자로 입력해 주세요.");
    const archiveKey = "room:" + roomId;
    const analysisKey = "room-analysis:" + roomId;
    const editKey = roomEdits.key(roomId);
    const read = async () => {
      const records = await storage.get([archiveKey, analysisKey, editKey]);
      const archive = records[archiveKey];
      if (archive?.contentId !== contentId) throw new Error("대화방 도감을 열어 주세요.");
      return { archive, current: state(contentId, records[analysisKey]),
        edits: records[editKey]?.contentId === contentId ? records[editKey] : null };
    };
    return locks.request("story-archive:analysis:" + roomId, { ifAvailable: true }, async (lock) => {
      if (!lock) return { status: "busy" };
      const initial = await read();
      if (initial.current.completed.includes(id)) return { status: "done", characters: 0, locations: 0 };
      const message = { id, role: "user", speaker: "직접 입력", text: trimmed };
      const { input } = makeBatch([message], initial.archive, initial.current, "openai", initial.edits);
      const { result, mode } = await request(input);
      return locks.request(roomEdits.lockName(roomId), {}, async () => {
        const latest = await read();
        const order = roomTimeline.nextOrder(latest.current);
        const { next, characters, locations } = applyResult({
          roomId, ...latest, messages: [{ ...message, order }], result, createdAt: Date.now(),
          newerThan: roomTimeline.nextOrder(initial.current) - 1
        });
        await storage.set({ [analysisKey]: { ...next, lastOrder: order,
          completed: [...latest.current.completed, id] } });
        return { status: "done", characters, locations, mode };
      });
    });
  }

  async function run({ roomId, contentId, mode, storage, locks, request, now = Date.now }) {
    const key = "room-analysis:" + roomId;
    return locks.request("story-archive:analysis:" + roomId, { ifAvailable: true }, async (lock) => {
      if (!lock) return { status: "busy" };
      const records = await storage.get(null);
      const archive = records["room:" + roomId];
      if (archive?.contentId !== contentId || !Array.isArray(archive.characters)) {
        throw new Error("초기 도감이 등록된 대화방을 열어 주세요.");
      }
      const current = state(contentId, records[key]);
      if (current.run?.status === "running" && current.run.until > now()) return { status: "busy" };
      const pending = selectMessages(records, roomId, contentId, current);
      if (!pending.length) return { status: "empty" };
      const editKey = roomEdits.key(roomId);
      const storedEdits = records[editKey];
      const edits = storedEdits?.contentId === contentId ? storedEdits : null;
      const { input, ids } = makeBatch(pending, archive, current, mode, edits);
      const messages = pending.slice(0, ids.length);
      const messageKeys = ids.map((id) => "message:" + roomId + ":" + id);
      await storage.set({ [key]: { ...current, run: { status: "running", ids, until: now() + leaseMs } } });

      try {
        const { result } = await request({ mode, input });
        return await locks.request(roomEdits.lockName(roomId), {}, async () => {
          const latest = await storage.get(["room:" + roomId, editKey, ...messageKeys]);
          roomTimeline.verifyBatch(messages, latest, roomId, contentId);
          const newest = latest[editKey];
          const refreshedArchive = latest["room:" + roomId];
          if (refreshedArchive?.contentId !== contentId) throw new Error("대화방 도감이 변경되었습니다.");
          const editsAtCommit = newest?.contentId === contentId ? newest : null;
          const { next, characters, locations } = applyResult({
            roomId, current, archive: refreshedArchive, edits: editsAtCommit, messages, result, createdAt: now()
          });
          await storage.set({ [key]: {
            ...next, completed: [...current.completed, ...ids], run: null
          } });
          return { status: "done", count: ids.length, characters, locations };
        });
      } catch (error) {
        // A failed status write leaves the running marker recoverable after its lease.
        try {
          await storage.set({ [key]: { ...current, run: { status: "failed", ids } } });
        } catch {
          throw new Error("분석 상태를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
        throw error;
      }
    });
  }

  return { run, runDirect, state, selectMessages };
})();
if (typeof module !== "undefined") module.exports = StoryRoomArchive;
