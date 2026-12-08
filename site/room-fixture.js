(() => {
  const main = document.querySelector("main");
  const originalUrl = location.href;
  let lastRoom = new URL(originalUrl);
  let mounted;
  let chat;
  let list = document.querySelector("#chat-messages");

  function readRoom() {
    const url = new URL(location.href);
    return url.pathname === "/room.html" && url.searchParams.get("roomId") && url.searchParams.get("contentId")
      ? url : null;
  }

  function sync() {
    const room = readRoom();
    const key = room && JSON.stringify([room.searchParams.get("contentId"), room.searchParams.get("roomId")]);
    if (key === mounted) return;
    chat?.stop();
    chat = undefined;
    mounted = key;
    document.querySelector("[data-initial-characters]")?.remove();
    const replacement = list.cloneNode(false);
    list.replaceWith(replacement);
    list = replacement;
    main.hidden = !room;
    if (!room) return;
    lastRoom = room;
    document.querySelector("#content-id").textContent = room.searchParams.get("contentId");
    document.querySelector("#room-id").textContent = room.searchParams.get("roomId");
    chat = StoryFixtureChat.mount(room.searchParams, list);
  }

  document.querySelector("#fixture-next-room").addEventListener("click", () => {
    const url = new URL(lastRoom);
    url.searchParams.set("roomId", crypto.randomUUID());
    history.pushState(null, "", url);
    sync();
  });
  document.querySelector("#fixture-leave-room").addEventListener("click", () => {
    history.pushState(null, "", "/index.html");
    sync();
  });
  document.querySelector("#fixture-first-room").addEventListener("click", () => {
    history.pushState(null, "", originalUrl);
    sync();
  });
  document.querySelector("#fixture-replace-list").addEventListener("click", () => {
    if (chat) list = chat.replaceList();
  });

  for (const button of document.querySelectorAll("[data-fixture-initial-count]")) {
    button.addEventListener("click", () => {
      const room = readRoom();
      if (!room) return;
      document.querySelector("[data-initial-characters]")?.remove();
      const container = document.createElement("div");
      container.hidden = true;
      container.dataset.initialCharacters = "";
      container.dataset.contentId = room.searchParams.get("contentId");
      const people = [
        ["서윤", "별지도를 그리는 지도 제작자."],
        ["아린", "항구의 종을 고치는 기술자."]
      ];
      for (const [characterName, description] of people.slice(0, Number(button.dataset.fixtureInitialCount))) {
        const row = document.createElement("div");
        row.dataset.character = "";
        const name = document.createElement("span");
        const detail = document.createElement("span");
        name.dataset.name = detail.dataset.description = "";
        name.textContent = characterName;
        detail.textContent = description;
        row.append(name, detail);
        container.append(row);
      }
      main.append(container);
    });
  }
  document.querySelector("#fixture-hide-first").addEventListener("click", () => {
    const first = list.querySelector('[data-state="complete"]');
    if (first) first.hidden = !first.hidden;
  });
  window.addEventListener("popstate", sync);
  sync();
})();
