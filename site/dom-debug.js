(() => {
  const origin = "http://127.0.0.1:8000";
  if (location.origin !== origin || location.pathname !== "/dom-debug.html") return;

  const environment = document.querySelector("#debug-environment");
  const frame = document.querySelector("#debug-frame");
  const startButton = document.querySelector("#debug-start");
  const stopButton = document.querySelector("#debug-stop");
  const copyButton = document.querySelector("#debug-copy");
  const exampleButton = document.querySelector("#debug-example");
  const status = document.querySelector("#debug-status");
  const output = document.querySelector("#debug-log");
  const localPath = "/room.html";
  const syntheticPath = "/adapter-fixture.html";
  const stateValues = new Set(["streaming", "complete", "cancelled", "idle"]);
  const classNames = ["debug-streaming", "debug-complete", "story-archive-message-highlight"];
  const tags = new Set(["ol", "ul", "li", "section", "article", "div", "span", "strong", "p", "em"]);
  const limit = 200;
  let session;
  let exampleTimer;
  let entries = [];
  let dropped = 0;

  function target() {
    const doc = frame.contentDocument;
    if (!doc || doc.location.origin !== origin) return;
    if (environment.value === "local" && doc.location.pathname === localPath) {
      return doc.querySelector("#chat-messages");
    }
    if (environment.value === "synthetic" && doc.location.pathname === syntheticPath) {
      return doc.querySelector("#synthetic-app [data-fixture-screen='room'] > [data-dom-debug-messages]");
    }
  }

  function render() {
    const header = dropped ? ["이전 " + dropped + "행 생략 · 최근 " + limit + "행 표시"] : [];
    output.value = [...header, ...entries.map(({ first, last, text, count }) =>
      "+" + first + (last === first ? "" : "–" + last) + " ms " + text +
      (count > 1 ? " ×" + count : ""))].join("\n");
    copyButton.disabled = !entries.length;
  }

  function describe(run, node) {
    if (!run.nodeIds.has(node)) run.nodeIds.set(node, ++run.lastId);
    const name = tags.has(node.localName) ? node.localName : "기타 요소";
    return name + "@" + run.nodeIds.get(node);
  }

  function structure(run, node) {
    return describe(run, node) + " · 클래스 " + classSummary(node.getAttribute("class")) +
      " · 상태 " + stateSummary(node.getAttribute("data-state"));
  }

  function classSummary(value) {
    const tokens = (value ?? "").split(/\s+/).filter(Boolean);
    const known = classNames.filter((name) => tokens.includes(name));
    const unknown = tokens.filter((name) => !classNames.includes(name)).length;
    return [...known, ...(unknown ? ["기타 " + unknown + "개"] : [])].join(", ") || "없음";
  }

  function stateSummary(value) {
    return value === null ? "없음" : stateValues.has(value) ? value : "기타";
  }

  function add(run, text, elapsed) {
    const previous = entries.at(-1);
    if (previous?.text === text && elapsed - previous.last <= 250) {
      previous.last = elapsed;
      previous.count++;
    } else {
      entries.push({ first: elapsed, last: elapsed, text, count: 1 });
      if (entries.length > limit) {
        entries.shift();
        dropped++;
      }
    }
  }

  function observe(run) {
    run.observer.observe(run.parent, { childList: true });
    run.observer.observe(run.root, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeOldValue: true,
      attributeFilter: ["class", "data-state", "aria-busy", "hidden"] });
  }

  function collect(run, records) {
    if (frame.contentDocument?.location.href !== run.href) return "화면이 바뀌어 기록을 종료했습니다.";
    const elapsed = Math.round(performance.now() - run.started);
    for (const record of records) {
      const { target: node } = record;
      if (record.type === "attributes") {
        const name = record.attributeName;
        const summary = name === "class" ? classSummary
          : name === "data-state" ? stateSummary
          : (value) => value === null ? "없음" : value === "true" || value === "false" ? value : "있음";
        add(run, "속성 변경 " + describe(run, node) + " " + name + " · 이전 " +
          summary(record.oldValue) + " / 관측값 " + summary(node.getAttribute(name)), elapsed);
      } else if (record.type === "characterData") {
        if (node.parentElement) add(run, "텍스트 변경 " + describe(run, node.parentElement), elapsed);
      } else {
        let textChanged = false;
        for (const [nodes, action] of [[record.removedNodes, "삭제"], [record.addedNodes, "추가"]]) {
          for (const changed of nodes) {
            if (node === run.parent && changed !== run.root && changed !== target()) continue;
            if (changed.nodeType === Node.ELEMENT_NODE) add(run, "요소 " + action + " " + structure(run, changed), elapsed);
            if (changed.nodeType === Node.TEXT_NODE) textChanged = true;
          }
        }
        if (textChanged) add(run, "텍스트 변경 " + describe(run, node), elapsed);
      }
    }
    const root = target();
    if (root !== run.root) {
      if (!root) return "메시지 영역이 사라져 기록을 종료했습니다.";
      run.observer.disconnect();
      run.root = root;
      run.parent = root.parentElement;
      observe(run);
    }
    if (!run.renderFrame) {
      run.renderFrame = requestAnimationFrame(() => {
        run.renderFrame = null;
        render();
      });
    }
  }

  function start() {
    const root = target();
    if (!root || session) return;
    entries = [];
    dropped = 0;
    render();
    const run = { root, parent: root.parentElement, href: frame.contentDocument.location.href,
      started: performance.now(), nodeIds: new WeakMap(), lastId: 0, lifetime: new AbortController() };
    run.observer = new MutationObserver((records) => {
      if (session !== run) return;
      const ended = collect(run, records);
      if (ended) stop(ended);
    });
    session = run;
    observe(run);
    frame.contentWindow.addEventListener("hashchange", () => stop("화면이 바뀌어 기록을 종료했습니다."),
      { signal: run.lifetime.signal });
    startButton.disabled = true;
    stopButton.disabled = false;
    status.textContent = "기록 중입니다.";
  }

  function stop(message = "기록을 종료했습니다.") {
    const run = session;
    if (run) {
      const pending = run.observer.takeRecords();
      if (pending.length) collect(run, pending);
      run.observer.disconnect();
      run.lifetime.abort();
      cancelAnimationFrame(run.renderFrame);
      session = null;
    }
    render();
    startButton.disabled = !target();
    stopButton.disabled = true;
    status.textContent = message;
  }

  function showEnvironment() {
    clearTimeout(exampleTimer);
    stop("로컬 화면을 여는 중입니다.");
    startButton.disabled = true;
    exampleButton.disabled = true;
    exampleButton.hidden = environment.value !== "synthetic";
    frame.src = environment.value === "synthetic" ? syntheticPath + "#room?story=cloud-library&thread=dom-debug"
      : localPath + "?contentId=dom-debug&roomId=" + crypto.randomUUID();
  }

  environment.addEventListener("change", showEnvironment);
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    if (doc?.location.origin !== origin) {
      stop("지원하는 로컬 테스트 화면이 아닙니다.");
      return;
    }
    if (environment.value === "synthetic" && doc.location.pathname === syntheticPath) {
      const room = doc.querySelector("#synthetic-app [data-fixture-screen='room']");
      if (room) {
        const messages = doc.createElement("section");
        messages.dataset.domDebugMessages = "";
        messages.setAttribute("aria-label", "DOM 기록용 가상 메시지");
        room.append(messages);
      }
    }
    stop(target() ? "준비됐습니다. 기록을 시작하세요." : "환경을 다시 선택해 메시지 영역을 여세요.");
    exampleButton.disabled = !target();
  });
  exampleButton.addEventListener("click", () => {
    const root = target();
    if (!root || environment.value !== "synthetic") return;
    const doc = root.ownerDocument;
    const row = doc.createElement("article");
    let body = doc.createElement("p");
    row.className = "debug-streaming";
    row.dataset.state = "streaming";
    row.setAttribute("aria-busy", "true");
    row.append(body);
    root.append(row);
    const changes = [
      () => { body.textContent = "구름 도서관의 "; },
      () => { body.firstChild.appendData("사서가 인사했다."); },
      () => {
        const replacement = doc.createElement("em");
        replacement.textContent = "사서가 인사했다.";
        body.replaceWith(replacement);
        body = replacement;
        row.className = "debug-complete";
        row.dataset.state = "complete";
        row.setAttribute("aria-busy", "false");
      },
      () => row.remove()
    ];
    exampleButton.disabled = true;
    function next() {
      if (!root.isConnected) {
        exampleButton.disabled = false;
        return;
      }
      changes.shift()();
      if (changes.length) exampleTimer = setTimeout(next, 180);
      else exampleButton.disabled = false;
    }
    exampleTimer = setTimeout(next, 180);
  });
  startButton.addEventListener("click", start);
  stopButton.addEventListener("click", () => stop());
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      status.textContent = "로그를 복사했습니다.";
    } catch {
      output.focus();
      output.select();
      status.textContent = "선택한 로그를 Ctrl+C로 복사하세요.";
    }
  });
  window.addEventListener("pagehide", () => {
    clearTimeout(exampleTimer);
    stop();
  });
  showEnvironment();
})();
