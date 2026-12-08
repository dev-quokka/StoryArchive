const StoryArchiveEditor = (() => {
  function create({ roomId, contentId, active, refresh, recordTimeline = false }) {
    const controls = document.createElement("div");
    controls.hidden = true;
    controls.className = "story-archive-editor";

    function button(text, type = "button") {
      const element = document.createElement("button");
      element.textContent = text;
      element.type = type;
      return element;
    }

    const addButton = button("+ 신규 등록");
    const form = document.createElement("form");
    form.hidden = true;
    const prompt = document.createElement("p");
    const fields = document.createElement("fieldset");
    const name = document.createElement("input");
    const description = document.createElement("textarea");
    name.maxLength = 120;
    description.maxLength = 500;

    function field(text, input) {
      const label = document.createElement("label");
      label.append(text, input);
      return label;
    }
    fields.append(field("이름 (필수)", name), field("설명", description));
    const place = document.createElement("select");
    const placeField = field("현재 위치", place);
    fields.append(placeField);
    let locations = [];

    const submit = button("저장", "submit");
    const cancel = button("취소");
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    form.append(prompt, fields, submit, cancel);
    controls.append(addButton, form, status);

    let kind = "characters";
    let selection;
    let saving = false;

    function begin(operation, entry) {
      if (saving) return;
      selection = { operation, entry, kind };
      const removing = operation === "delete";
      prompt.textContent = removing ? "‘" + entry.name + "’ 항목을 삭제할까요?"
        : operation === "add" ? "신규 항목 등록" : "항목 수정";
      fields.hidden = fields.disabled = removing;
      submit.textContent = removing ? "삭제 확인" : "저장";
      name.value = entry?.name ?? "";
      description.value = entry?.description ?? "";
      placeField.hidden = !recordTimeline || kind !== "characters";
      place.replaceChildren(new Option(entry ? "저장된 위치 유지" : "선택 안 함", ""));
      for (const { id, name } of locations) place.add(new Option(name, id));
      status.textContent = "";
      form.hidden = false;
      (removing ? cancel : name).focus();
    }

    function close() {
      selection = undefined;
      form.hidden = true;
    }

    addButton.addEventListener("click", () => begin("add"));
    cancel.addEventListener("click", () => {
      close();
      status.textContent = "";
      addButton.focus();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!active() || saving || !selection) return;
      const { operation, entry, kind: selectedKind } = selection;
      saving = submit.disabled = cancel.disabled = true;
      fields.disabled = true;
      status.textContent = "";
      try {
        await StoryRoomEdits.save({
          roomId, contentId, kind: selectedKind, operation,
          entry: { id: entry?.id, previousName: entry?.name, previousDescription: entry?.description,
            name: name.value, description: description.value, placeId: placeField.hidden ? "" : place.value },
          storage: chrome.storage.local, locks: navigator.locks, recordTimeline
        });
        close();
        status.textContent = operation === "delete" ? "삭제했습니다." : "저장했습니다.";
        addButton.focus();
        await refresh();
      } catch (error) {
        status.textContent = "변경하지 못했습니다. " + error.message;
      } finally {
        saving = submit.disabled = cancel.disabled = false;
        fields.disabled = operation === "delete";
      }
    });

    function select(next) {
      if (saving) return false;
      if (kind !== next) {
        close();
        status.textContent = "";
        kind = next;
      }
      return true;
    }

    function actions(entry) {
      const row = document.createElement("div");
      row.className = "story-card-actions";
      const edit = button("");
      const remove = button("");
      edit.append(StoryArchiveView.icon("edit"));
      remove.append(StoryArchiveView.icon("remove"));
      edit.title = "수정";
      remove.title = "삭제";
      edit.setAttribute("aria-label", entry.name + " 수정");
      remove.setAttribute("aria-label", entry.name + " 삭제");
      edit.addEventListener("click", () => begin("edit", entry));
      remove.addEventListener("click", () => begin("delete", entry));
      row.append(edit, remove);
      return row;
    }

    return { controls, actions, select, setLocations(next) { locations = next; } };
  }

  return { create };
})();
