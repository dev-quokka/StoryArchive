const assert = require("node:assert/strict");
const { test } = require("node:test");
const { layout, searchNames } = require("../extension/archive-view");

test("dock only when the chat right edge leaves the full panel and both gaps", () => {
  const viewport = { width: 1600, height: 900 };
  assert.deepEqual(layout(viewport, { right: 1200, top: 28 }, 90),
    { mode: "docked", left: 1216, top: 28, width: 350, height: 856 });
  assert.equal(layout(viewport, { right: 1219, top: 28 }, 90).mode, "overlay");
  assert.deepEqual(layout(viewport, { right: 1600, top: 0 }, 0, 1536),
    { mode: "docked", left: 1186, top: 16, width: 350, height: 868 });
  assert.equal(layout({ ...viewport, width: 1099 }, { right: 1099, top: 0 }, 0, 1035).mode, "overlay");
});

test("overlay fits the viewport and preserves access to the header", () => {
  const display = { width: 320, height: 640 };
  const panel = layout(display, { right: 312, top: 12 }, 72);
  assert.equal(panel.mode, "overlay");
  assert.equal(panel.top, 80);
  assert(panel.left >= 16);
  assert(panel.left + panel.width <= display.width - 16);
  assert(panel.top + panel.height <= display.height - 16);
});

test("local name search supports Hangul normalization, spacing, casing and an empty query", () => {
  const entries = [{ name: "서윤", description: "도현을 만났다" }, { name: "도현" }, { name: "Ari" }];
  assert.deepEqual(searchNames(entries, "  서윤".normalize("NFD")), [entries[0]]);
  assert.deepEqual(searchNames(entries, "도현"), [entries[1]]);
  assert.deepEqual(searchNames(entries, " AR "), [entries[2]]);
  assert.deepEqual(searchNames(entries, ""), entries);
});

test("overlay tracks host-container scrolling and skips scrolling inside the archive", () => {
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  class Element {}
  const hostScroller = new Element();
  const archiveScroller = new Element();
  const pageWindow = new EventTarget();
  pageWindow.innerHeight = 640;
  const addEventListener = pageWindow.addEventListener.bind(pageWindow);
  let scroll;
  pageWindow.addEventListener = (type, listener, options) => {
    if (type === "scroll" && options.capture) scroll = listener;
    addEventListener(type, listener, options);
  };
  let controlsBottom = 80;
  const controls = { getBoundingClientRect: () => ({ bottom: controlsBottom }) };
  const panel = { hidden: true, dataset: {}, style: {}, contains: (node) => node === archiveScroller };
  const backdrop = Object.assign(new EventTarget(), { style: {} });
  const button = Object.assign(new EventTarget(), { setAttribute() {} });
  const close = Object.assign(new EventTarget(), { focus() {} });
  const doc = Object.assign(new EventTarget(), { documentElement: { clientWidth: 400 } });
  const script = readFileSync(require.resolve("../extension/archive-view"), "utf8");
  const view = runInNewContext(script + "\nStoryArchiveView", {
    Element, window: pageWindow, document: doc,
    ResizeObserver: class { observe() {} disconnect() {} }
  });
  const controller = new AbortController();
  view.bindPlacement({
    session: { controls, active: () => !controller.signal.aborted, signal: controller.signal,
      onDispose: (callback) => controller.signal.addEventListener("abort", callback, { once: true }) },
    panel, button, close, backdrop
  });

  button.dispatchEvent(new Event("click"));
  assert.equal(panel.style.top, "88px");
  controlsBottom = 56;
  scroll({ target: archiveScroller });
  assert.equal(panel.style.top, "88px");
  scroll({ target: hostScroller });
  assert.equal(panel.style.top, "64px");
  assert.equal(backdrop.style.top, "64px");
  controller.abort();
});
