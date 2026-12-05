export const documentTypes = ["Incident report", "Clinical record", "Correspondence", "Other"];

export async function classifyWithOpenAI(
  excerpt: string,
  model: string,
  apiKey: string,
  transport = fetch,
) {
  const response = await transport("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      model,
      store: false,
      max_output_tokens: 128,
      instructions: "Classify the fictional case excerpt into exactly one of the provided document types.",
      input: excerpt,
      text: { format: {
        type: "json_schema",
        name: "document_classification",
        strict: true,
        schema: {
          type: "object",
          properties: { type: { type: "string", enum: documentTypes } },
          required: ["type"],
          additionalProperties: false,
        },
      } },
    }),
  });
  const transportDetails = {
    httpStatus: response.status,
    requestId: response.headers.get("x-request-id") ?? undefined,
  };
  if (!response.ok) return { providerResponse: transportDetails };
  const result = await response.json().catch(() => null);
  const providerResponse = {
    ...transportDetails,
    id: typeof result?.id === "string" ? result.id : undefined,
    model: typeof result?.model === "string" ? result.model : undefined,
  };
  if (!result) return { providerResponse };
  const inputTokens = result.usage?.input_tokens;
  const outputTokens = result.usage?.output_tokens;
  const cached = result.usage?.input_tokens_details?.cached_tokens;
  const cachedInputTokens = Number.isSafeInteger(cached) && cached >= 0 && cached <= inputTokens
    ? cached as number : undefined;
  const usage = Number.isSafeInteger(inputTokens) && inputTokens >= 0
    && Number.isSafeInteger(outputTokens) && outputTokens >= 0
    ? { inputTokens, outputTokens, cachedInputTokens }
    : undefined;
  try {
    if (result.status !== "completed") return { usage, providerResponse };
    const text = result.output.flatMap((item: { content?: unknown[] }) => item.content ?? [])
      .find((item: { type?: string }) => item.type === "output_text")?.text;
    const suggestion = JSON.parse(text).type;
    return { suggestion: documentTypes.includes(suggestion) ? suggestion as string : undefined, usage, providerResponse };
  } catch {
    return { usage, providerResponse };
  }
}
