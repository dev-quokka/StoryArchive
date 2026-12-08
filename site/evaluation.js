(() => {
  const roomId = "evaluation";
  const archive = { contentId: roomId, characters: [] };
  const key = "room-analysis:" + roomId;
  const records = { ["room:" + roomId]: archive };
  const storage = {
    async get(keys) { return Object.fromEntries(keys.map((key) => [key, records[key]])); },
    async set(values) { Object.assign(records, values); }
  };
  const form = document.querySelector("#evaluation");
  const code = document.querySelector("#code");
  const story = document.querySelector("#story");
  const status = document.querySelector("#status");
  const submit = form.querySelector("button");

  function showList(id, rows) {
    const items = rows.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    });
    document.getElementById(id).replaceChildren(...items);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    story.readOnly = true;
    code.readOnly = true;
    status.textContent = "분석 중";
    try {
      const authorization = "Bearer " + code.value.trim();
      async function request(options) {
        const response = await fetch("/api/story-analysis", {
          ...options, headers: { Authorization: authorization, ...options?.headers }
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        return data;
      }
      const { mode } = await request();
      const result = await StoryRoomArchive.runDirect({
        roomId, contentId: roomId, text: story.value, id: crypto.randomUUID(), storage, locks: navigator.locks,
        request: (input) => request({
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, input })
        })
      });
      if (result.status === "busy") {
        status.textContent = "다른 분석이 진행 중입니다. 잠시 후 다시 시도해 주세요.";
        return;
      }
      const state = records[key];
      const locations = StoryRoomEdits.view("locations", archive, state, null);
      const characters = StoryRoomEdits.view("characters", archive, state, null);
      showList("characters", characters.map((entry) =>
        [entry.name, entry.description, StoryRoomPositions.describe(state.positions?.[entry.id], locations)].filter(Boolean).join(" · ")));
      showList("locations", locations.map((entry) => [entry.name, entry.description].filter(Boolean).join(" · ")));
      showList("timeline", StoryTimelineView.group(state.timeline).flatMap((group) =>
        group.events.map(StoryTimelineView.describe)));
      story.value = "";
      status.textContent = mode === "mock" ? "모의 분석 완료" : "AI 분석 완료";
    } catch (error) {
      status.textContent = "분석 실패 · " + error.message;
    } finally {
      submit.disabled = false;
      story.readOnly = false;
      code.readOnly = false;
    }
  });
})();
