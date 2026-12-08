const StoryRoomTimeline = (() => {
  const editsApi = typeof module !== "undefined" ? require("./room-edits") : StoryRoomEdits;

  function nextOrder(state) {
    let latest = state.lastOrder ?? 0;
    for (const event of state.timeline ?? []) latest = Math.max(latest, event.messageOrder);
    for (const position of Object.values(state.positions ?? {})) latest = Math.max(latest, position.order);
    return latest + 1;
  }

  function verifyBatch(selected, records, roomId, contentId) {
    let lastOrder = 0;
    for (const message of selected) {
      const saved = records["message:" + roomId + ":" + message.id];
      if (typeof message.id !== "string" || !message.id.trim() ||
          !Number.isSafeInteger(message.order) || message.order <= lastOrder ||
          !saved || saved.id !== message.id || saved.contentId !== contentId ||
          saved.order !== message.order || saved.text !== message.text ||
          saved.role !== message.role || saved.speaker !== message.speaker) {
        throw new Error("같은 대화방의 근거 메시지와 순서를 확인할 수 없습니다.");
      }
      lastOrder = message.order;
    }
  }

  function append({ roomId, current, next, archive, edits, messages, additions, createdAt }) {
    const timeline = [...(current.timeline ?? [])];
    const ids = new Set(timeline.map((event) => event.id));

    function record(type, subject, message, movement = {}) {
      const { from, to } = movement;
      const id = JSON.stringify([roomId, message.id, type, subject.id, from?.id, to?.id]);
      if (ids.has(id)) return;
      ids.add(id);
      timeline.push({
        id, roomId, type, subject: { id: subject.id, name: subject.name },
        ...movement, messageId: message.id, messageOrder: message.order, createdAt
      });
    }

    for (const [type, entries] of additions) {
      for (const entry of entries) record(type, entry, messages[entry.messageIndex]);
    }

    const batch = new Map(messages.map((message) => [message.id, message]));
    const places = new Map(editsApi.entries("locations", archive, next, edits).map((place) => [place.id, place]));
    for (const character of editsApi.view("characters", archive, next, edits)) {
      const previous = current.positions?.[character.id]?.confirmed;
      const confirmed = next.positions[character.id]?.confirmed;
      if (!previous || !confirmed || previous.placeId === confirmed.placeId) continue;
      const from = places.get(previous.placeId);
      const to = places.get(confirmed.placeId);
      const message = batch.get(confirmed.messageId);
      if (!from || !to || !message || message.order !== confirmed.order) {
        throw new Error("위치 변경의 장소 또는 근거 메시지를 확인할 수 없습니다.");
      }
      record("character_moved", character, message, {
        from: { id: from.id, name: from.name }, to: { id: to.id, name: to.name }
      });
    }
    return timeline.sort((a, b) => a.messageOrder - b.messageOrder);
  }

  return { verifyBatch, append, nextOrder };
})();
if (typeof module !== "undefined") module.exports = StoryRoomTimeline;
