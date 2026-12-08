(() => {
  if (!StoryArchiveRoom.supports(location.href)) return;
  const log = "[Story Archive]";
  const roomKey = (roomId) => `room:${roomId}`;
  const documentLifetime = new AbortController();
  const controller = StoryRoomSession.create({
    isValid: () => Boolean(chrome.runtime?.id),
    onInvalidated: () => documentLifetime.abort(),
    read() {
      return StoryArchiveRoom.snapshot(location.href, document);
    },
    mount(session) {
      const { showError, analysisFooter, placeToolbar } = addArchivePanel(session);
      void StoryRoomInitial.ensure(
        { roomId: session.storageRoomId, contentId: session.contentId },
        { status: "available", characters: [] }, chrome.storage.local, navigator.locks
      ).then(() => {
        if (session.active()) StoryDirectAnalysis.bind(session, analysisFooter);
      }).catch((error) => showError(error.message));
      return placeToolbar;
    }
  });
  const { signal } = documentLifetime;
  document.addEventListener("DOMContentLoaded", controller.sync, { signal, once: true });
  window.navigation?.addEventListener("currententrychange", controller.sync, { signal });
  for (const event of ["popstate", "pageshow"]) window.addEventListener(event, controller.sync, { signal });
  const contextCheck = setInterval(controller.sync, 500);
  signal.addEventListener("abort", () => {
    clearInterval(contextCheck);
  }, { once: true });
  window.addEventListener("pagehide", controller.stop, { signal });
  controller.sync();


  function addArchivePanel(session) {
    const { controls, panelRoot, storageRoomId: roomId, contentId } = session;

    const toolbar = document.createElement("div");
    toolbar.className = session.floating ? "story-archive-toolbar story-archive-floating" : "story-archive-toolbar";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "story-archive-toggle";
    button.setAttribute("aria-label", "인물·장소 도감");
    button.title = "인물·장소 도감";
    button.append(StoryArchiveView.icon("book"));
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "story-archive-panel");
    toolbar.append(button);
    function placeToolbar() {
      if (toolbar.parentNode !== controls) controls.append(toolbar);
    }
    placeToolbar();

    const panel = document.createElement("aside");
    panel.id = "story-archive-panel";
    panel.hidden = true;
    panel.setAttribute("aria-labelledby", "story-archive-title");

    const header = document.createElement("header");
    header.className = "story-archive-header";
    const title = document.createElement("h2");
    title.id = "story-archive-title";
    title.append(StoryArchiveView.icon("book"), "스토리 도감");
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "story-archive-close";
    closeButton.setAttribute("aria-label", "도감 닫기");
    closeButton.append(StoryArchiveView.icon("close"));
    header.append(title, closeButton);
    const body = document.createElement("div");
    body.className = "story-archive-list";
    body.tabIndex = 0;
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", "도감 목록");
    body.textContent = "도감을 불러오는 중입니다.";
    const backdrop = document.createElement("div");
    backdrop.className = "story-archive-backdrop";
    backdrop.hidden = true;
    backdrop.setAttribute("aria-hidden", "true");
    panel.append(header, body);
    panelRoot.append(backdrop, panel);
    session.onDispose(() => { toolbar.remove(); backdrop.remove(); panel.remove(); });
    StoryArchiveView.bindPlacement({ session, panel, button, close: closeButton, backdrop });
    function restorePlacement() {
      placeToolbar();
      if (!session.floating) return;
      if (backdrop.parentNode !== panelRoot) panelRoot.append(backdrop);
      if (panel.parentNode !== panelRoot) panelRoot.append(panel);
    }

    const search = document.createElement("label");
    search.className = "story-archive-search";
    const query = document.createElement("input");
    query.type = "search";
    query.placeholder = "이름으로 검색";
    query.setAttribute("aria-label", "도감 이름 검색");
    search.append(StoryArchiveView.icon("search"), query);
    const tabs = document.createElement("div");
    tabs.className = "story-archive-tabs";
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "도감 종류");
    const peopleTab = document.createElement("button");
    const placesTab = document.createElement("button");
    const timelineTab = document.createElement("button");
    peopleTab.type = placesTab.type = timelineTab.type = "button";
    tabs.append(peopleTab, placesTab, timelineTab);
    tabs.hidden = true;
    const analysisFooter = document.createElement("footer");
    analysisFooter.className = "story-archive-update";
    analysisFooter.hidden = true;
    body.before(tabs, search);
    panel.append(analysisFooter);
    console.info(log, "대화방 도감 버튼 추가", { contentId, roomId });

    let selected = "characters";
    const timeline = StoryTimelineView.create(body, session.signal);
    panel.insertBefore(timeline.controls, body);
    const archiveKey = roomKey(roomId);
    const analysisKey = "room-analysis:" + roomId;
    const editKey = StoryRoomEdits.key(roomId);
    const editor = StoryArchiveEditor.create({ roomId, contentId, active: session.active,
      refresh: () => refresh(), recordTimeline: true });
    panel.insertBefore(editor.controls, body);
    let revision = 0;
    query.addEventListener("input", () => {
      body.scrollTop = 0;
      void refresh();
    }, { signal: session.signal });
    const refresh = async () => {
      if (!session.active()) return;
      const currentRevision = ++revision;
      try {
        const records = await chrome.storage.local.get([archiveKey, analysisKey, editKey]);
        if (!session.active() || currentRevision !== revision) return;
        const archive = records[archiveKey];
        if (!archive || archive.contentId !== contentId) {
          tabs.hidden = search.hidden = editor.controls.hidden = timeline.controls.hidden = true;
          body.textContent = "이 대화방에 저장된 도감이 없습니다.";
          console.info(log, "대화방 도감 없음", { key: archiveKey, contentId, roomId });
          return;
        }

        const discovered = StoryRoomArchive.state(contentId, records[analysisKey]);
        const edits = records[editKey]?.contentId === contentId ? records[editKey] : null;
        const characters = StoryRoomEdits.view("characters", archive, discovered, edits);
        const locations = StoryRoomEdits.view("locations", archive, discovered, edits);
        editor.setLocations(locations);
        peopleTab.textContent = "인물 도감 (" + characters.length + ")";
        placesTab.textContent = "장소 도감 (" + locations.length + ")";
        timelineTab.textContent = "타임라인 (" + discovered.timeline.length + ")";
        const placesSelected = selected === "locations";
        const timelineSelected = selected === "timeline";
        peopleTab.setAttribute("aria-pressed", String(selected === "characters"));
        placesTab.setAttribute("aria-pressed", String(placesSelected));
        timelineTab.setAttribute("aria-pressed", String(timelineSelected));
        tabs.hidden = false;
        search.hidden = editor.controls.hidden = timelineSelected;
        timeline.controls.hidden = !timelineSelected;
        if (timelineSelected) {
          timeline.render(discovered.timeline);
          return;
        }

        const allEntries = placesSelected ? locations : characters;
        const entries = StoryArchiveView.searchNames(allEntries, query.value);
        const initialNotice = !placesSelected && archive.initialStatus === "unavailable"
          ? "초기 등장인물 정보를 아직 확보하지 못했습니다." : "";
        if (!entries.length) {
          body.textContent = allEntries.length ? "검색 결과가 없습니다."
            : initialNotice || (placesSelected ? "등록된 장소가 없습니다." : "등록된 인물이 없습니다.");
          return;
        }
        const list = document.createElement("dl");
        for (const entry of entries) {
          const term = document.createElement("dt");
          const detail = document.createElement("dd");
          const label = entry.source === "creator" ? "기본 인물"
            : entry.source === "manual" ? "직접 등록"
            : placesSelected ? "" : "신규 인물";
          const card = document.createElement("div");
          card.className = "story-archive-card";
          const name = document.createElement("span");
          name.textContent = entry.name;
          term.append(name);
          if (label) {
            const badge = document.createElement("small");
            badge.textContent = label;
            term.append(badge);
          }
          if (entry.description) {
            const description = document.createElement("p");
            description.textContent = entry.description;
            detail.append(description);
          }
          if (!placesSelected) {
            const position = document.createElement("div");
            position.className = "story-archive-position";
            position.textContent = StoryRoomPositions.describe(discovered.positions?.[entry.id], locations);
            detail.append(position);
          }
          if (entry.source === "creator" && entry.original) {
            const original = document.createElement("details");
            const summary = document.createElement("summary");
            const text = document.createElement("div");
            summary.textContent = "크리에이터 원본";
            text.textContent = entry.original.name + " · " + entry.original.description;
            original.append(summary, text);
            detail.append(original);
          }
          detail.append(editor.actions(entry));
          card.append(term, detail);
          list.append(card);
        }
        const scrollTop = body.scrollTop;
        body.replaceChildren();
        if (initialNotice) {
          const notice = document.createElement("p");
          notice.textContent = initialNotice;
          body.append(notice);
        }
        body.append(list);
        body.scrollTop = scrollTop;
        console.info(log, "저장된 대화방 도감 표시", { key: archiveKey, count: entries.length });
      } catch (error) {
        if (!session.active() || currentRevision !== revision) return;
        body.textContent = "도감을 불러오지 못했습니다.";
        console.error(log, "대화방 도감 조회 실패", error);
      }
    };
    for (const [tab, kind] of [[peopleTab, "characters"], [placesTab, "locations"], [timelineTab, "timeline"]]) {
      tab.addEventListener("click", () => {
        if (selected === kind || !editor.select(kind)) return;
        selected = kind;
        body.scrollTop = 0;
        void refresh();
      }, { signal: session.signal });
    }
    const onChanged = (changes, area) => {
      if (area === "local" && (changes[archiveKey] || changes[analysisKey] || changes[editKey])) void refresh();
    };
    session.subscribe(chrome.storage.onChanged, onChanged);
    void refresh();
    return {
      analysisFooter,
      placeToolbar: restorePlacement,
      showError(error) {
        if (session.active()) body.textContent = error;
      }
    };
  }
})();
