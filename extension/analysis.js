const StoryCaseAnalysis = (() => {
  async function initialize(session) {
    const section = session.caseAnalysis;
    if (!section) return;
    const select = section.querySelector("#analysis-case");
    const button = section.querySelector("#analyze-story");
    const input = section.querySelector("#analysis-input");
    const status = section.querySelector("#analysis-status");
    const output = section.querySelector("#analysis-output");
    button.disabled = true;
    select.disabled = false;
    select.replaceChildren();
    input.textContent = output.textContent = "";
    const modeText = (mode) => mode === "openai" ? "실제 AI 분석" : "모의 응답";
    let catalog;

    try {
      catalog = await StoryAnalysisClient.catalog(session.signal);
      if (!session.active()) return;
      for (const { id, label } of catalog.cases) select.add(new Option(label, id));
    } catch {
      if (!session.active()) return;
      status.textContent = "분석 사례를 불러오지 못했습니다. 로컬 서버를 확인해 주세요.";
      return;
    }

    function showInput() {
      const selected = catalog.cases.find(({ id }) => id === select.value);
      const { messages, knownCharacters, knownLocations } = selected.input;
      input.textContent = [
        ...messages,
        `기존 인물 · ${knownCharacters.join(", ")}`,
        `기존 장소 · ${knownLocations.join(", ")}`
      ].join("\n");
      output.textContent = "";
      status.textContent = catalog.mode === "openai"
        ? "실제 AI 분석 모드 · 버튼을 누르면 선택한 가상 사례를 OpenAI에 전송합니다."
        : "모의 응답 모드 · 선택한 가상 사례의 예상 결과를 표시합니다.";
    }

    select.addEventListener("change", showInput, { signal: session.signal });
    showInput();
    button.disabled = false;
    button.addEventListener("click", async () => {
      button.disabled = select.disabled = true;
      output.textContent = "";
      status.textContent = "분석 중";
      const start = performance.now();
      try {
        const data = await StoryAnalysisClient.request({ caseId: select.value, mode: catalog.mode });
        if (!session.active()) return;
        output.textContent = JSON.stringify(data.result, null, 2);
        const tokens = data.usage
          ? `입력 토큰 ${data.usage.inputTokens ?? "미제공"} · 출력 토큰 ${data.usage.outputTokens ?? "미제공"}`
          : "토큰 사용량 미제공";
        status.textContent = `${modeText(data.mode)} · 성공 · ${data.elapsedMs} ms · ${tokens}`;
      } catch (error) {
        if (!session.active()) return;
        const message = error.name === "TimeoutError" ? "요청 시간이 초과되었습니다." : error.message;
        status.textContent = `${modeText(catalog.mode)} · 실패 · ${Math.round(performance.now() - start)} ms · ${message}`;
      } finally {
        if (session.active()) button.disabled = select.disabled = false;
      }
    }, { signal: session.signal });
  }
  return { initialize };
})();
