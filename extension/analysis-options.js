const form = document.querySelector("form");
const server = document.querySelector("#server");
const code = document.querySelector("#code");
const save = form.querySelector("button[type=submit]");
const clear = document.querySelector("#clear");
const status = document.querySelector("#status");
const codeState = document.querySelector("#code-state");

async function initialize() {
  const [{ analysisServer }, { analysisAccessCode }] = await Promise.all([
    chrome.storage.local.get("analysisServer"), chrome.storage.session.get("analysisAccessCode")
  ]);
  let hasCode = Boolean(analysisAccessCode);
  server.value = analysisServer === "local" ? "local" : "render";
  function showCodeState() {
    codeState.textContent = hasCode ? "이 세션에 코드가 저장되어 있습니다." : "저장된 코드가 없습니다.";
  }
  showCodeState();

  async function change(action) {
    if (save.disabled) return;
    save.disabled = clear.disabled = true;
    delete status.dataset.error;
    try {
      await action();
    } catch {
      status.textContent = "설정을 변경하지 못했습니다. 다시 시도해 주세요.";
      status.dataset.error = "true";
    } finally {
      save.disabled = false;
      clear.disabled = !hasCode;
      showCodeState();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void change(async () => {
      const value = code.value.trim();
      if ((value && !/^[A-Za-z0-9_-]{32}$/.test(value)) || (server.value === "render" && !value && !hasCode)) {
        status.textContent = "발급받은 32자 평가용 접근 코드를 입력해 주세요.";
        status.dataset.error = "true";
        return;
      }
      if (value) {
        await chrome.storage.session.set({ analysisAccessCode: value });
        hasCode = true;
        code.value = "";
      }
      await chrome.storage.local.set({ analysisServer: server.value });
      status.textContent = "분석 설정을 저장했습니다.";
    });
  });
  clear.addEventListener("click", () => {
    void change(async () => {
      await chrome.storage.session.remove("analysisAccessCode");
      hasCode = false;
      code.value = "";
      status.textContent = "평가용 접근 코드를 삭제했습니다.";
    });
  });
  save.disabled = false;
  clear.disabled = !hasCode;
}

void initialize().catch(() => {
  status.textContent = "분석 설정을 읽을 수 없습니다.";
  status.dataset.error = "true";
});
