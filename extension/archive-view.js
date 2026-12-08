const StoryArchiveView = (() => {
  const panelWidth = 350;
  const gap = 16;
  const wideViewport = 1100;

  function layout(viewport, chat, headerBottom, floatingEdge) {
    const floating = floatingEdge !== undefined;
    const docked = floating ? viewport.width >= wideViewport
      : viewport.width - chat.right >= panelWidth + gap * 2;
    const top = Math.max(gap, Math.min(docked && !floating ? chat.top : headerBottom + 8, viewport.height - 180));
    const right = Math.max(gap, Math.min(floatingEdge ?? chat.right, viewport.width - gap));
    const width = docked && !floating ? panelWidth : Math.min(panelWidth, Math.max(0, right - gap));
    return {
      mode: docked ? "docked" : "overlay",
      left: docked && !floating ? chat.right + gap : right - width,
      top, width, height: Math.max(0, viewport.height - top - gap)
    };
  }

  function searchNames(entries, query) {
    const normalize = (value) => value.normalize("NFC").trim().toLowerCase();
    const term = normalize(query);
    return entries.filter(({ name }) => normalize(name).includes(term));
  }

  const paths = {
    book: "M12 7c-3-2-6-2-9-1v13c3-1 6-1 9 1 3-2 6-2 9-1V6c-3-1-6-1-9 1Zm0 0v13",
    close: "m6 6 12 12M18 6 6 18",
    search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.7-1.8L20 20",
    edit: "m5 14 10-10 5 5L10 19l-6 1 1-6Zm8-8 5 5",
    person: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    pin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    move: "M4 12h16m-6-6 6 6-6 6",
    remove: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 3v6m4-6v6"
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }

  function bindPlacement({ session, panel, button, close, backdrop }) {
    function place() {
      if (panel.hidden || !session.active()) return;
      const chat = session.chatSurface?.getBoundingClientRect() ?? { right: document.documentElement.clientWidth, top: 0 };
      const width = document.documentElement.clientWidth;
      const floatingEdge = session.floating ? button.getBoundingClientRect().left - 8 : undefined;
      const placement = layout({ width, height: window.innerHeight }, chat,
        session.floating ? 0 : session.controls.getBoundingClientRect().bottom, floatingEdge);
      panel.dataset.placement = placement.mode;
      for (const name of ["left", "top", "width", "height"]) panel.style[name] = placement[name] + "px";
      backdrop.style.top = placement.top + "px";
      backdrop.hidden = placement.mode !== "overlay";
    }

    function setOpen(open) {
      if (!session.active()) return;
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      if (open) {
        place();
        close.focus({ preventScroll: true });
      } else {
        backdrop.hidden = true;
        button.focus({ preventScroll: true });
      }
    }

    const { signal } = session;
    button.addEventListener("click", () => setOpen(panel.hidden), { signal });
    close.addEventListener("click", () => setOpen(false), { signal });
    backdrop.addEventListener("click", () => setOpen(false), { signal });
    document.addEventListener("pointerdown", (event) => {
      if (panel.hidden || panel.dataset.placement !== "overlay") return;
      if (!panel.contains(event.target) && !button.contains(event.target) && event.target !== backdrop) setOpen(false);
    }, { signal });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || panel.hidden || event.defaultPrevented) return;
      if (panel.dataset.placement === "docked" && !panel.contains(event.target) && !button.contains(event.target)) return;
      event.preventDefault();
      setOpen(false);
    }, { signal });
    window.addEventListener("resize", place, { signal });
    // Capture scroll events from host containers as well as the page.
    window.addEventListener("scroll", (event) => {
      if (!(event.target instanceof Element) || !panel.contains(event.target)) place();
    }, { signal, capture: true, passive: true });
    const observer = new ResizeObserver(place);
    if (session.chatSurface) observer.observe(session.chatSurface);
    observer.observe(session.controls);
    session.onDispose(() => observer.disconnect());
    return {
      closeOverlay() {
        if (!panel.hidden && panel.dataset.placement === "overlay") setOpen(false);
      }
    };
  }

  return { layout, searchNames, icon, bindPlacement };
})();
if (typeof module !== "undefined") module.exports = StoryArchiveView;

