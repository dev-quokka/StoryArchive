const app = document.querySelector("#synthetic-app");
const castMembers = [
  { name: "하진", description: "구름 도서관의 첫 지도를 그린 기록관." },
  { name: "보라", description: "도서관의 이동 시간을 기록하는 수습 사서." }
];

function showCast(cast) {
  const list = cast.querySelector("ul");
  for (const { name, description } of castMembers) {
    const member = document.createElement("li");
    member.className = "cast-member";
    const heading = document.createElement("h3");
    heading.textContent = name;
    const text = document.createElement("p");
    text.textContent = description;
    member.append(heading, text);
    list.append(member);
  }
  cast.dataset.fixtureCast = "ready";
}

function configureMessages(section) {
  const key = "story-archive:synthetic-delta-chat";
  const read = () => JSON.parse(localStorage.getItem(key)) ?? { lastOrder: 2, messages: [] };
  const update = (change) => navigator.locks.request(key, () => {
    const history = read();
    const result = change(history);
    localStorage.setItem(key, JSON.stringify(history));
    return result;
  });
  const list = section.querySelector("[data-fixture-message-list]");
  const history = read();
  list.dataset.fixtureActivationOrder = String(history.lastOrder);
  const stream = section.querySelector("[data-fixture-stream]");
  const cancel = section.querySelector("[data-fixture-cancel]");
  section.hidden = false;

  function render({ order, role, text }, state = "complete") {
    const row = document.createElement("li");
    Object.assign(row.dataset, { messageId: "fixture-" + order, order, role,
      speaker: role === "user" ? "사용자" : "하진", state });
    const body = document.createElement("span");
    body.dataset.messageText = "";
    body.textContent = text;
    row.append(body);
    list.insertBefore(row, [...list.children].find((item) => Number(item.dataset.order) > order) ?? null);
    return row;
  }

  render({ order: 2, role: "character", text: "어제 구름 도서관에서 만났어요." });
  for (const message of history.messages) render(message);
  section.querySelector("[data-fixture-history]").addEventListener("click", () => {
    render({ order: 1, role: "user", text: "지난 장면을 다시 확인합니다." });
  }, { once: true });
  section.querySelector("[data-fixture-repeat]").addEventListener("click", () => {
    const row = [...list.children].findLast((item) => item.dataset.state === "complete");
    if (row) row.replaceWith(row.cloneNode(true));
  });

  section.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector("input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    const message = await update((current) => {
      const next = { order: ++current.lastOrder, role: "user", text };
      current.messages.push(next);
      return next;
    });
    render(message);
  });

  let finishTimer;
  let reply;
  function reset() {
    stream.disabled = false;
    cancel.disabled = true;
  }
  stream.addEventListener("click", async () => {
    stream.disabled = true;
    const message = await update((current) => ({
      order: ++current.lastOrder, role: "character", text: "새로운 구름 지도를 찾았어요."
    }));
    reply = render({ ...message, text: "새로운 구름…" }, "streaming");
    cancel.disabled = false;
    finishTimer = setTimeout(async () => {
      if (!section.isConnected) return;
      cancel.disabled = true;
      await update((current) => current.messages.push(message));
      reply.querySelector("[data-message-text]").textContent = message.text;
      reply.dataset.state = "complete";
      reset();
    }, 1200);
  });
  cancel.addEventListener("click", () => {
    clearTimeout(finishTimer);
    reply.dataset.state = "cancelled";
    reset();
  });
}

function configureRoom(screen, params) {
  const contentId = params.get("story");
  const roomId = params.get("thread");
  const title = screen.querySelector("h1");
  const status = screen.querySelector("[data-fixture-status]");
  const idsButton = screen.querySelector("[data-reveal-ids]");
  const castButton = screen.querySelector("[data-reveal-cast]");
  const cast = screen.querySelector("[data-fixture-cast]");

  function publishIds() {
    if (!contentId?.trim() || !roomId?.trim()) {
      title.textContent = "식별자 없는 대화방";
      status.textContent = "콘텐츠 ID와 대화방 ID가 필요합니다.";
      return;
    }
    screen.dataset.fixtureStory = contentId;
    screen.dataset.fixtureThread = roomId;
    title.textContent = "구름 도서관 · " + roomId;
    status.textContent = "콘텐츠 " + contentId + " · 대화방 " + roomId;
    idsButton.hidden = true;
  }

  if (params.get("ids") === "pending") {
    idsButton.hidden = false;
    title.textContent = "식별자 확인 중";
    status.textContent = "식별자가 제공되면 도감 버튼이 나타납니다.";
    idsButton.addEventListener("click", publishIds, { once: true });
  } else {
    publishIds();
  }

  const header = screen.querySelector("header");
  const headerStatus = screen.querySelector("[data-fixture-header-status]");
  header.addEventListener("click", (event) => {
    if (event.target.matches('[data-testid="chat-header-model"]')) headerStatus.textContent = "모델 선택 버튼 실행";
    if (event.target.matches('[aria-label="Open chat menu"]')) headerStatus.textContent = "대화 메뉴 버튼 실행";
  });

  if (params.get("tools") === "pending") {
    let tools = header.querySelector("[data-fixture-tools]");
    const template = tools.cloneNode(true);
    tools.remove();
    const toolsButton = screen.querySelector("[data-fixture-replace-tools]");
    toolsButton.hidden = false;
    toolsButton.addEventListener("click", () => {
      const next = template.cloneNode(true);
      if (tools.parentNode) tools.replaceWith(next);
      else header.append(next);
      tools = next;
      toolsButton.textContent = "삽입 지점 교체";
    });
  }

  if (roomId === "beta") {
    cast.dataset.fixtureCast = "ready";
    castButton.hidden = true;
  } else {
    castButton.addEventListener("click", () => {
      showCast(cast);
      castButton.hidden = true;
    }, { once: true });
  }
}

function render() {
  const route = location.hash || "#intro";
  const [path, query] = route.split("?");
  const type = path === "#intro" || path === "#intro-target" ? "intro" : path === "#room" ? "room" : "other";
  const screen = document.querySelector("#synthetic-" + type).content.firstElementChild.cloneNode(true);
  screen.dataset.fixtureRoute = route;
  if (type === "room") {
    configureRoom(screen, new URLSearchParams(query));
    if (route === "#room?story=cloud-library&thread=delta&tools=pending&ui=target") {
      configureMessages(screen.querySelector("[data-fixture-chat]"));
    }
  }
  if (route === "#intro-target") {
    const cast = screen.querySelector("[data-fixture-cast]");
    showCast(cast);
    cast.hidden = false;
    screen.querySelector("[data-fixture-target-room]").hidden = false;
  }
  app.replaceChildren(screen);
}

window.addEventListener("hashchange", render);
render();
