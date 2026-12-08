const StoryRoomPositions = (() => {
  const editsApi = typeof module !== "undefined" ? require("./room-edits") : StoryRoomEdits;
  const { normalize } = editsApi;

  function uniqueMatch(rows, name) {
    const key = normalize(name);
    const matches = rows.filter((entry) => [entry.name, entry.original?.name, ...(entry.aliases ?? [])]
      .some((candidate) => candidate && normalize(candidate) === key));
    return matches.length === 1 ? matches[0] : undefined;
  }

  function merge(updates, messages, archive, current, edits) {
    if (!Array.isArray(updates) || !updates.every((item) =>
      item && typeof item.characterName === "string" && item.characterName.trim() &&
      Number.isInteger(item.messageIndex) && item.messageIndex >= 0 && item.messageIndex < messages.length &&
      (item.status === "UPDATED" ? typeof item.locationName === "string" && item.locationName.trim() :
        ["UNKNOWN", "UNCHANGED"].includes(item.status) && item.locationName === null))) {
      throw new Error("위치 분석 응답 형식이 올바르지 않습니다.");
    }
    const characters = editsApi.view("characters", archive, current, edits);
    const places = editsApi.view("locations", archive, current, edits);
    const positions = { ...current.positions };
    // Stable sort retains narrative order for events inside the same message.
    for (const event of [...updates].sort((a, b) => a.messageIndex - b.messageIndex)) {
      if (event.status === "UNCHANGED") continue;
      const character = uniqueMatch(characters, event.characterName);
      if (!character) continue;
      const message = messages[event.messageIndex];
      const previous = positions[character.id];
      const newer = !previous || message.order >= previous.order;
      if (event.status === "UNKNOWN") {
        if (newer) positions[character.id] = {
          ...previous, status: "UNKNOWN", order: message.order, messageId: message.id
        };
        continue;
      }

      const place = uniqueMatch(places, event.locationName);
      if (!place || (previous?.confirmed && message.order < previous.confirmed.order)) continue;
      const confirmed = { placeId: place.id, messageId: message.id, order: message.order };
      positions[character.id] = newer
        ? { status: "UPDATED", messageId: message.id, order: message.order, confirmed }
        : { ...previous, confirmed };
    }
    return positions;
  }

  function context(archive, current, edits) {
    const places = editsApi.view("locations", archive, current, edits);
    return editsApi.view("characters", archive, current, edits)
      .filter((entry) => current.positions?.[entry.id])
      .sort((a, b) => current.positions[b.id].order - current.positions[a.id].order)
      .slice(0, 24)
      .map((entry) => {
        const saved = current.positions[entry.id];
        const place = places.find(({ id }) => id === saved.confirmed?.placeId);
        if (!place && saved.status === "UPDATED") return null;
        return {
          characterName: entry.name,
          status: saved.status,
          lastConfirmedLocation: place?.name ?? null
        };
      }).filter(Boolean);
  }

  function describe(saved, visiblePlaces) {
    if (!saved) return "확인된 위치 없음";
    const place = visiblePlaces.find(({ id }) => id === saved.confirmed?.placeId);
    if (!place) return "현재 위치 확인 불가 · 표시할 마지막 확인 위치 없음";
    return saved.status === "UNKNOWN"
      ? "현재 위치 확인 불가 · 마지막 확인 위치: " + place.name
      : "마지막으로 확인된 위치: " + place.name;
  }

  return { merge, context, describe };
})();
if (typeof module !== "undefined") module.exports = StoryRoomPositions;
