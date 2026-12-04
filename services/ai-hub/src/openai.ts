const documentTypes = ["Incident report", "Clinical record", "Correspondence", "Other"];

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
  if (!response.ok) throw new Error("Provider request failed");
  const result = await response.json();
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
    if (result.status !== "completed") return { usage };
    const text = result.output.flatMap((item: { content?: unknown[] }) => item.content ?? [])
      .find((item: { type?: string }) => item.type === "output_text")?.text;
    const suggestion = JSON.parse(text).type;
    return { suggestion: documentTypes.includes(suggestion) ? suggestion as string : undefined, usage };
  } catch {
    return { usage };
  }
}
