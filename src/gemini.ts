export async function geminiJson(key: string, input: string, instructions: string, schema: object, modelOverride?: string): Promise<string> {
  const rawModel = (modelOverride || process.env.GEMINI_MODEL || "gemini-flash-latest").trim();
  const model = rawModel.replace(/^(?:models|gemini)\//i, "") || "gemini-flash-latest";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    signal: AbortSignal.timeout(25000),
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: "user", parts: [{ text: input }] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema },
    }),
  });
  if (!response.ok) throw new Error("Gemini request failed");
  const payload = await response.json();
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((part: { thought?: boolean }) => !part.thought)
    .map((part: { text?: string }) => part.text).join("");
}

