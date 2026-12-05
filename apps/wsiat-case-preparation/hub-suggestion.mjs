export function hubSuggestion(sourceId, applySuggestion) {
  const panel = document.createElement("div");
  const button = document.createElement("button");
  const result = document.createElement("p");
  button.type = "button";
  button.textContent = "Get AI Hub suggestion";
  result.setAttribute("role", "status");
  panel.append(button, result);
  button.addEventListener("click", async () => {
    button.disabled = true;
    result.textContent = "Requesting suggestion…";
    try {
      const response = await fetch("/v1/capabilities/wsiat.document-classification", {
        method: "POST",
        headers: { "X-Ruby-Demo-Document": sourceId },
      });
      const { suggestion, requestId, code } = await response.json();
      if (requestId) document.querySelector("#ai-request-trace").elements.requestId.value = requestId;
      if (response.status === 403 && code === "capability_disabled") {
        result.textContent = "AI Hub classification is paused. Manual classification is available.";
        return;
      }
      if (response.status === 429) {
        result.textContent = code === "daily_recorded_cost_stop"
          ? "The daily recorded-cost stop has been reached. Manual classification is available."
          : "The daily AI Hub demo limit has been reached.";
        return;
      }
      if (!response.ok) throw new Error("Suggestion unavailable");
      result.textContent = `Suggested type: ${suggestion}. Reviewer confirmation required. Request ${requestId}.`;
      if (applySuggestion) applySuggestion(suggestion, requestId);
    } catch {
      result.textContent = "The AI Hub suggestion is unavailable. You can continue reviewing the source.";
    } finally {
      button.disabled = false;
      document.dispatchEvent(new Event("ai-hub-request-completed"));
    }
  });
  return panel;
}
