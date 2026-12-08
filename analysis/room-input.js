const nameList = (value) => Array.isArray(value) && value.length <= 500 &&
  value.every((name) => typeof name === "string" && name.trim() && name.length <= 120);

function validName(value) {
  return typeof value === "string" && value.trim() && value.length <= 120;
}

function roomFixture(input) {
  const knownPositions = input?.knownPositions ?? [];
  if (!Array.isArray(knownPositions) || knownPositions.length > 24 ||
      !knownPositions.every((item) => item && validName(item.characterName) &&
        ["UPDATED", "UNKNOWN"].includes(item.status) &&
        (validName(item.lastConfirmedLocation) ||
          (item.status === "UNKNOWN" && item.lastConfirmedLocation === null)))) return null;
  if (!input || !nameList(input.knownCharacters) || !nameList(input.knownLocations) ||
      !Array.isArray(input.messages) || !input.messages.length || input.messages.length > 12 ||
      !input.messages.every((item) => item && ["user", "character"].includes(item.role) &&
        typeof item.speaker === "string" && item.speaker.trim() && item.speaker.length <= 120 &&
        typeof item.text === "string" && item.text.trim() && item.text.length <= 2000)) return null;

  const messages = input.messages.map(({ role, speaker, text }) => ({ role, speaker, text }));
  const expected = { newCharacters: [], newLocations: [], locationUpdates: [] };
  for (const [messageIndex, { text }] of messages.entries()) {
    for (const line of text.split(/\r?\n/)) {
      // Explicit annotations make this mock repeatable without a model.
      const position = /^(위치|이동 중|유지)\s*:\s*([^|\r\n]{1,120})(?:\|\s*([^|\r\n]{1,120}))?$/u.exec(line.trim());
      if (position) {
        const [, marker, characterName, locationName] = position;
        if (marker === "위치" ? locationName?.trim() : !locationName) {
          const status = { 위치: "UPDATED", "이동 중": "UNKNOWN", 유지: "UNCHANGED" }[marker];
          expected.locationUpdates.push({ characterName: characterName.trim(), status,
            locationName: locationName?.trim() ?? null, messageIndex });
        }
        continue;
      }
      const match = /^(인물|장소)\s*:\s*([^|\r\n]{1,120})\|\s*(.{1,500})$/u.exec(line.trim());
      if (!match) continue;
      const [, kind, name, description] = match;
      const key = kind === "인물" ? "newCharacters" : "newLocations";
      expected[key].push({ name: name.trim(), description: description.trim(), messageIndex });
    }
  }

  return {
    input: {
      messages, knownCharacters: input.knownCharacters, knownLocations: input.knownLocations,
      knownPositions: knownPositions.map(({ characterName, status, lastConfirmedLocation }) =>
        ({ characterName, status, lastConfirmedLocation }))
    },
    trackPositions: true,
    expected
  };
}

module.exports = { roomFixture };
