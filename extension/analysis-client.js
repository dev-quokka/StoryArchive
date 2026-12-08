const StoryAnalysisClient = (() => {
  const endpoint = "http://127.0.0.1:8000/api/story-analysis";

  async function read(options, timeout, signal) {
    const deadline = AbortSignal.timeout(timeout);
    const response = await fetch(endpoint, {
      ...options, signal: signal ? AbortSignal.any([signal, deadline]) : deadline
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "분석 요청에 실패했습니다.");
    return data;
  }

  return {
    catalog: (signal) => read({}, 5000, signal),
    request: (body) => read({
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    }, 25000)
  };
})();
