const startForm = document.querySelector("#start-chat");

if (startForm) {
  // A new visit, including Back/Forward restoration, starts a new room.
  function prepareRoom() {
    startForm.elements.namedItem("contentId").value = document.querySelector("#story").dataset.contentId;
    startForm.elements.namedItem("roomId").value = crypto.randomUUID();
    startForm.querySelector("button").disabled = false;
    document.querySelector("#start-status").textContent = "";
  }

  prepareRoom();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) prepareRoom();
  });
} else {
  const params = new URLSearchParams(location.search);
  document.querySelector("#content-id").textContent = params.get("contentId") || "없음";
  document.querySelector("#room-id").textContent = params.get("roomId") || "없음";
}
