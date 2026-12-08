const StoryTimelineView = (() => {
  const types = {
    character_added: { label: "인물", icon: "person" },
    location_added: { label: "장소", icon: "pin" },
    character_moved: { label: "이동", icon: "move" }
  };

  function group(events, filter = "all", order = "recent") {
    const cards = new Map();
    for (const event of events) {
      if (filter !== "all" && event.type !== filter) continue;
      if (!cards.has(event.messageId)) {
        cards.set(event.messageId, {
          messageId: event.messageId, messageOrder: event.messageOrder, events: []
        });
      }
      cards.get(event.messageId).events.push(event);
    }
    const direction = order === "oldest" ? 1 : -1;
    return [...cards.values()].sort((a, b) => direction * (a.messageOrder - b.messageOrder));
  }

  function describe(event) {
    const name = event.subject.name;
    if (event.type === "character_added") return name + " · 신규 등장";
    if (event.type === "location_added") return name + " · 신규 등록";
    return name + " · " + event.from.name + " → " + event.to.name;
  }

  function create(body, signal, openReference) {
    const controls = document.createElement("div");
    controls.className = "story-timeline-controls";
    controls.hidden = true;

    function select(label, options) {
      const field = document.createElement("label");
      const control = document.createElement("select");
      for (const [value, text] of options) control.add(new Option(text, value));
      field.append(label, control);
      controls.append(field);
      return control;
    }

    const filter = select("기록 유형", [
      ["all", "전체"], ...Object.entries(types).map(([type, { label }]) => [type, label])
    ]);
    const order = select("정렬", openReference
      ? [["recent", "최근 메시지 순"], ["oldest", "오래된 메시지 순"]]
      : [["recent", "최근 기록 순"], ["oldest", "오래된 기록 순"]]);
    let events = [];
    let preview;
    let previewId;
    const slots = new Map();
    const buttons = new Map();
    let renderedRoot;
    let renderedKey;

    function paintPreview(messageId) {
      const slot = slots.get(messageId);
      if (!slot) return;
      slot.replaceChildren();
      slot.hidden = !preview || previewId !== messageId;
      if (slot.hidden) return;
      const notice = document.createElement("p");
      notice.textContent = preview.status === "loading" ? "저장된 메시지를 확인하는 중입니다."
        : preview.status === "saved" ? "화면의 원본으로 이동할 수 없습니다. 저장된 메시지 미리보기입니다."
        : "화면의 원본과 저장된 메시지를 확인할 수 없습니다.";
      slot.append(notice);
      if (preview.status === "saved") {
        if (typeof preview.speaker === "string" && preview.speaker.trim()) {
          const speaker = document.createElement("strong");
          speaker.textContent = preview.speaker;
          slot.append(speaker);
        }
        const text = document.createElement("p");
        text.textContent = preview.text;
        slot.append(text);
      }
    }

    function showPreview(messageId, result) {
      const previous = previewId;
      previewId = messageId;
      preview = result;
      paintPreview(previous);
      if (messageId !== previous) paintPreview(messageId);
    }

    function render(next = events) {
      events = next;
      const cards = group(events, filter.value, order.value).map(({ messageId, messageOrder, events }) => ({
        messageId, messageOrder, rows: events.map((event) => ({ type: event.type, text: describe(event) }))
      }));
      const emptyMessage = cards.length ? "" : events.length
        ? "선택한 유형의 기록이 없습니다." : "아직 타임라인 기록이 없습니다.";
      const key = JSON.stringify([filter.value, order.value, emptyMessage, cards]);
      // Storage updates clone the records, and another tab in the panel may have replaced the shared body.
      if (renderedRoot && body.firstChild === renderedRoot && renderedKey === key) return;

      const focused = document.activeElement;
      const focusedId = focused?.parentElement?.dataset.messageId;
      const restoreId = buttons.get(focusedId) === focused ? focusedId : undefined;
      const scrollTop = body.scrollTop;
      slots.clear();
      buttons.clear();
      const replace = (root) => {
        renderedRoot = root;
        renderedKey = key;
        body.replaceChildren(root);
        body.scrollTop = scrollTop;
        buttons.get(restoreId)?.focus({ preventScroll: true });
      };
      if (!cards.length) {
        const notice = document.createElement("p");
        notice.textContent = emptyMessage;
        replace(notice);
        return;
      }

      const list = document.createElement("ol");
      list.className = "story-timeline-list";
      for (const group of cards) {
        const card = document.createElement("li");
        card.className = "story-archive-card";
        card.dataset.messageId = group.messageId;
        const heading = document.createElement("h3");
        heading.textContent = (openReference ? "메시지 " : "기록 ") + group.messageOrder;
        const items = document.createElement("ul");
        for (const row of group.rows) {
          const item = document.createElement("li");
          const { label, icon } = types[row.type];
          const text = document.createElement("span");
          text.textContent = row.text;
          item.append(StoryArchiveView.icon(icon), text);
          item.setAttribute("aria-label", label + " · " + text.textContent);
          items.append(item);
        }
        card.append(heading, items);
        list.append(card);
        if (!openReference) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "story-timeline-reference";
        button.textContent = "원본 대화 확인";
        button.setAttribute("aria-label", heading.textContent + " 원본 대화 확인");
        button.addEventListener("click", () => void openReference(group.messageId), { signal });
        buttons.set(group.messageId, button);
        const slot = document.createElement("div");
        slot.className = "story-timeline-preview";
        slot.setAttribute("role", "status");
        slots.set(group.messageId, slot);
        paintPreview(group.messageId);
        card.append(button, slot);
      }
      replace(list);
    }

    for (const control of [filter, order]) {
      control.addEventListener("change", () => {
        body.scrollTop = 0;
        render();
      }, { signal });
    }
    return { controls, render, showPreview };
  }

  return { group, describe, create };
})();
if (typeof module !== "undefined") module.exports = StoryTimelineView;
