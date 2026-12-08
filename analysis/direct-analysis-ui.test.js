const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const script = readFileSync(require.resolve("../extension/direct-analysis-ui"), "utf8");

function setup() {
  class Element {
    listeners = new Map();
    value = "";
    append() {}
    focus() {}
    setAttribute() {}
    closest() { return this.archive ? this : null; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    fire(type, properties) {
      this.listeners.get(type)?.({ isTrusted: true, ...properties });
    }
  }
  const window = new Element();
  const document = new Element();
  const controls = [];
  document.createElement = (tag) => {
    const element = new Element();
    element.tag = tag;
    element.archive = true;
    controls.push(element);
    return element;
  };
  let selected = "";
  const story = new Element();
  document.getSelection = () => ({ isCollapsed: !selected, anchorNode: story,
    focusNode: story, toString: () => selected });
  const ui = runInNewContext(script + "\nStoryDirectAnalysis", { window, document, Element, URLSearchParams });
  ui.bind({ source: "http://127.0.0.1:8000", signal: new AbortController().signal,
    active: () => true }, new Element());
  const importButton = controls.find((element) => element.textContent === "선택 내용 가져오기");
  const pointer = { target: story, isPrimary: true, pointerId: 1, button: 0, clientX: 10, clientY: 10 };
  const input = controls.find((element) => element.tag === "textarea");
  function select(text) {
    selected = text;
    document.fire("pointerup", { ...pointer, clientX: 80 });
  }
  function pointerDown(target) {
    window.fire("pointerdown", { ...pointer, target });
    document.fire("pointerdown", { ...pointer, target });
  }
  return { window, document, story, pointer, importButton, input, select, pointerDown,
    collapse() { selected = ""; } };
}

for (const target of ["archive", "page"]) {
  test("selection collapsed during " + target + " click before import", () => {
    const { document, story, importButton, input, select, pointerDown, collapse } = setup();
    pointerDown(story);
    const text = "인물: 미루 | 여행자";
    select(text);
    collapse();
    pointerDown(target === "archive" ? importButton : story);
    document.fire("selectionchange");
    importButton.fire("click");
    assert.equal(input.value, target === "archive" ? text : "");
  });
}

test("trusted drag imports when pointerdown propagation ends at window", () => {
  const { window, pointer, importButton, input, select } = setup();
  const text = "인물: 미루 | 여행자";
  // A window capture listener stops propagation: document only receives pointerup.
  window.fire("pointerdown", pointer);
  select(text);
  importButton.fire("click");
  assert.equal(input.value, text);
});
