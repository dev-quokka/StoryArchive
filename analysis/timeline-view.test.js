const assert = require("node:assert/strict");
const { test } = require("node:test");
const { group, describe } = require("../extension/timeline-view");

const character = { messageId: "a", messageOrder: 2, createdAt: 900, type: "character_added", subject: { name: "나래" } };
const location = { messageId: "a", messageOrder: 2, createdAt: 500, type: "location_added", subject: { name: "정원" } };
const movement = { messageId: "b", messageOrder: 7, createdAt: 100, type: "character_moved",
  subject: { name: "나래" }, from: { name: "정원" }, to: { name: "광장" } };

test("timeline groups by evidence ID and sorts by message order in both directions", () => {
  const events = [location, movement, character];
  assert.deepEqual(group(events), [
    { messageId: "b", messageOrder: 7, events: [movement] },
    { messageId: "a", messageOrder: 2, events: [location, character] }
  ]);
  assert.deepEqual(group(events, "all", "oldest").map(({ messageId }) => messageId), ["a", "b"]);
  assert.deepEqual(events, [location, movement, character]);
});

test("each type filter only keeps matching events, including partial evidence cards", () => {
  const events = [character, location, movement];
  for (const event of events) {
    assert.deepEqual(group(events, event.type).flatMap(({ events }) => events), [event]);
  }
  assert.deepEqual(group([character], "character_moved"), []);
  assert.deepEqual(group([]), []);
});

test("all three labels use recorded snapshots independently of the live archive", () => {
  assert.equal(describe(character), "나래 · 신규 등장");
  assert.equal(describe(location), "정원 · 신규 등록");
  assert.equal(describe(movement), "나래 · 정원 → 광장");
});

function createView() {
  const { readFileSync } = require("node:fs");
  const vm = require("node:vm");
  const document = { createElement, activeElement: null };

  function createElement(tag) {
    return {
      tag, children: [], dataset: {}, scrollTop: 0, value: "", listeners: {},
      get firstChild() { return this.children[0]; },
      contains(node) { return this === node || this.children.some((child) => child?.contains?.(node)); },
      append(...children) {
        for (const child of children) if (typeof child === "object") child.parentElement = this;
        this.children.push(...children);
      },
      replaceChildren(...children) {
        if (this.children.some((child) => child?.contains?.(document.activeElement))) document.activeElement = null;
        this.children = [];
        this.scrollTop = 0;
        this.append(...children);
      },
      add(option) {
        this.append(option);
        if (this.children.length === 1) this.value = option.value;
      },
      addEventListener(event, fn) { this.listeners[event] = fn; },
      setAttribute() {},
      focus(options) { document.activeElement = this; this.focusOptions = options; }
    };
  }

  const module = { exports: {} };
  vm.runInNewContext(readFileSync(require.resolve("../extension/timeline-view"), "utf8"), {
    document, module, StoryArchiveView: { icon() { return createElement("svg"); } },
    Option: function Option(label, value) { this.value = value; }
  });
  const body = createElement("div");
  const opened = [];
  const view = module.exports.create(body, new AbortController().signal, (id) => opened.push(id));
  const button = (id) => body.firstChild.children.find((card) => card.dataset.messageId === id)
    ?.children.find((child) => child.tag === "button");
  const select = (control, value) => {
    const input = view.controls.children[control].children[1];
    input.value = value;
    input.listeners.change();
  };
  return { view, body, document, button, select, opened, createElement };
}

test("unchanged visible records keep DOM identity, focus, scroll and the open preview", () => {
  const { view, body, document, button } = createView();
  view.render([character]);
  const previous = button("a");
  previous.focus();
  view.showPreview("a", { status: "saved", speaker: "사용자", text: "원문" });
  const preview = previous.parentElement.children.at(-1);
  body.scrollTop = 63;
  view.render([{ ...structuredClone(character), createdAt: 9999 }]);
  assert.equal(button("a"), previous);
  assert.equal(document.activeElement, previous);
  assert.equal(body.scrollTop, 63);
  assert.equal(previous.parentElement.children.at(-1), preview);
  assert.equal(preview.children.at(-1).textContent, "원문");
});

test("new records restore focus by message ID without scrolling and retain reference actions", () => {
  const { view, body, document, button, opened } = createView();
  view.render([character]);
  const previous = button("a");
  previous.focus();
  view.showPreview("a", { status: "saved", text: "원문" });
  body.scrollTop = 87;
  view.render([character, movement]);
  const replacement = button("a");
  assert.notEqual(replacement, previous);
  assert.equal(document.activeElement, replacement);
  assert.equal(replacement.focusOptions.preventScroll, true);
  assert.equal(body.scrollTop, 87);
  assert.equal(replacement.parentElement.children.at(-1).children.at(-1).textContent, "원문");
  replacement.listeners.click();
  assert.deepEqual(opened, ["a"]);
});

test("removed targets do not transfer focus to a different card or back from a filter", () => {
  const { view, body, document, button, select } = createView();
  view.render([character, movement]);
  button("a").focus();
  select(0, "character_moved");
  assert.equal(button("a"), undefined);
  assert.equal(document.activeElement, null);
  assert.equal(body.scrollTop, 0);
  select(0, "all");
  assert.equal(document.activeElement, null);
});

test("reopening the view after body replacement never steals external focus", () => {
  const { view, body, document, button, createElement, select } = createView();
  view.render([character, movement]);
  const external = createElement("button");
  external.focus();
  select(1, "oldest");
  assert.equal(body.firstChild.children[0].dataset.messageId, "a");
  body.replaceChildren(createElement("p"));
  view.render(structuredClone([character, movement]));
  assert.equal(document.activeElement, external);
  assert(button("a"));
});
