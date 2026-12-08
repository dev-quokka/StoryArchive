const StoryAdapters = (() => {
  function select(adapters, href) {
    return adapters.find((adapter) => adapter.supports(href));
  }

  function storageRoomId({ source, roomId, contentId }) {
    // Local room IDs are UUIDs. Keep the existing keys and lock names.
    if (source === "local") return roomId;
    // Encode the whole tuple and exclude ":" from the message key prefix.
    return "~" + encodeURIComponent(JSON.stringify([source, contentId, roomId]));
  }

  function headerPlacement(scope, { requireModelLabel = true } = {}) {
    const modelSelector = 'button[data-testid="chat-header-model"]' +
      (requireModelLabel ? '[aria-label="Select AI model"]' : "");
    const models = scope?.querySelectorAll(modelSelector);
    const menus = scope?.querySelectorAll('button[aria-label="Open chat menu"]');
    if (models?.length !== 1 || menus?.length !== 1) return { controls: null, toolbarBefore: null };
    const [model] = models;
    const [menu] = menus;
    const controls = menu.parentElement;
    let modelItem = model;
    while (modelItem.parentElement && modelItem.parentElement !== controls) {
      modelItem = modelItem.parentElement;
    }
    if (controls && modelItem.parentElement === controls) {
      const doc = controls.ownerDocument;
      const display = modelItem === model ? null : doc?.defaultView?.getComputedStyle(controls).display;
      const isWrappedFlex = controls !== doc?.body && controls !== doc?.documentElement &&
        (display === "flex" || display === "inline-flex");
      const children = Array.from(controls.children);
      if ((modelItem === model || isWrappedFlex) && children.indexOf(modelItem) < children.indexOf(menu)) {
        return { controls, toolbarBefore: menu };
      }
    }
    return { controls: null, toolbarBefore: null };
  }

  function readFixtureCast(screen) {
    const cast = screen.querySelector('[data-fixture-cast="ready"]');
    if (!cast) return { status: "unavailable" };

    const characters = Array.from(cast.querySelectorAll(".cast-member"), (member) => ({
      name: member.querySelector("h3")?.textContent,
      description: member.querySelector("p")?.textContent
    }));
    if (characters.some(({ name, description }) => !name?.trim() || typeof description !== "string")) {
      return { status: "unavailable" };
    }
    return { status: "available", characters };
  }

  return { select, storageRoomId, headerPlacement, readFixtureCast };
})();
if (typeof module !== "undefined") module.exports = StoryAdapters;
