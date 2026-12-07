import { geminiJson } from "./gemini.ts";
import { isAiEnabled } from "./store.ts";

export type LlmProvider = "openai-compatible" | "gemini" | "openai" | "anthropic";

export interface LlmConfig {
  provider: LlmProvider;
  apiKey?: string;
  model: string;
  baseUrl?: string;
}

export interface LlmJsonRequest {
  name: string;
  input: string;
  instructions: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
  timeoutMs?: number;
}

const DEFAULT_GEMINI_MODEL = "gemini-flash-latest";
const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
const DEFAULT_ANTHROPIC_MODEL = "claude-3-5-haiku-latest";
const DEFAULT_COMPATIBLE_MODEL = "gpt-4.1-mini";

function trimTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function parseProvider(raw: string | undefined): LlmProvider | null {
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  if (value === "openai-compatible" || value === "compatible" || value === "custom") return "openai-compatible";
  if (value === "gemini" || value === "google") return "gemini";
  if (value === "openai") return "openai";
  if (value === "anthropic" || value === "claude") return "anthropic";
  return null;
}

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  const explicit = parseProvider(env.LLM_PROVIDER);
  const baseUrl = env.LLM_BASE_URL?.trim();
  const llmKey = env.LLM_API_KEY?.trim();
  const llmModel = env.LLM_MODEL?.trim();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();

  if (explicit === "openai-compatible" || (!explicit && baseUrl)) {
    const resolvedBase = trimTrailingSlash(baseUrl || env.OPENAI_BASE_URL || "https://api.openai.com/v1");
    const apiKey = llmKey || openaiKey;
    if (!baseUrl && !apiKey) return null;
    return {
      provider: "openai-compatible",
      apiKey,
      model: llmModel || env.OPENAI_MODEL?.trim() || DEFAULT_COMPATIBLE_MODEL,
      baseUrl: resolvedBase,
    };
  }

  if (explicit === "gemini" || (!explicit && geminiKey)) {
    const apiKey = geminiKey || llmKey;
    if (!apiKey) return null;
    return {
      provider: "gemini",
      apiKey,
      model: env.GEMINI_MODEL?.trim() || llmModel || DEFAULT_GEMINI_MODEL,
    };
  }

  if (explicit === "openai" || (!explicit && openaiKey)) {
    const apiKey = openaiKey || llmKey;
    if (!apiKey) return null;
    return {
      provider: "openai",
      apiKey,
      model: env.OPENAI_MODEL?.trim() || llmModel || DEFAULT_OPENAI_MODEL,
      baseUrl: trimTrailingSlash(env.OPENAI_BASE_URL || "https://api.openai.com/v1"),
    };
  }

  if (explicit === "anthropic" || (!explicit && anthropicKey)) {
    const apiKey = anthropicKey || llmKey;
    if (!apiKey) return null;
    return {
      provider: "anthropic",
      apiKey,
      model: env.ANTHROPIC_MODEL?.trim() || llmModel || DEFAULT_ANTHROPIC_MODEL,
      baseUrl: trimTrailingSlash(env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"),
    };
  }

  return null;
}

export function isLlmAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return isAiEnabled() && resolveLlmConfig(env) !== null;
}

export function getLlmProviderLabel(env: NodeJS.ProcessEnv = process.env): string {
  const config = resolveLlmConfig(env);
  if (!config) return "None configured";
  const names: Record<LlmProvider, string> = {
    "openai-compatible": "OpenAI-compatible",
    gemini: "Gemini",
    openai: "OpenAI",
    anthropic: "Anthropic",
  };
  return `${names[config.provider]} (${config.model})`;
}

async function callOpenAiResponses(config: LlmConfig, req: LlmJsonRequest): Promise<string> {
  const isObjectSchema = req.schema.type === "object";
  const format = isObjectSchema
    ? { type: "json_schema", name: req.name, strict: true, schema: req.schema }
    : { type: "json_object" };
  const instructions = isObjectSchema
    ? req.instructions
    : `${req.instructions} Return valid JSON matching this schema: ${JSON.stringify(req.schema)}`;

  const response = await fetch(`${config.baseUrl ?? "https://api.openai.com/v1"}/responses`, {
    method: "POST",
    signal: AbortSignal.timeout(req.timeoutMs ?? 20000),
    headers: {
      Authorization: `Bearer ${config.apiKey ?? ""}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      store: false,
      instructions,
      input: req.input,
      max_output_tokens: req.maxTokens ?? 1200,
      text: { format },
    }),
  });
  if (!response.ok) throw new Error(`OpenAI request failed (${response.status})`);
  const payload = await response.json();
  const parts = payload.output?.flatMap((item: { content?: unknown[] }) => item.content ?? []);
  const text = parts?.find((part: { type: string }) => part.type === "output_text")?.text;
  if (typeof text !== "string" || !text.trim()) throw new Error("OpenAI returned empty output");
  return stripJsonFences(text);
}

async function callOpenAiCompatible(config: LlmConfig, req: LlmJsonRequest): Promise<string> {
  const baseUrl = trimTrailingSlash(config.baseUrl ?? "https://api.openai.com/v1");
  const endpoint = /\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const isObjectSchema = req.schema.type === "object";
  const systemPrompt = `${req.instructions}\n\nRespond with ONLY valid JSON matching this JSON schema:\n${JSON.stringify(req.schema)}`;
  const baseBody: Record<string, unknown> = {
    model: config.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: req.input },
    ],
    max_tokens: req.maxTokens ?? 1200,
  };

  if (isObjectSchema) {
    baseBody.response_format = {
      type: "json_schema",
      json_schema: { name: req.name, strict: true, schema: req.schema },
    };
  }

  const timeoutMs = req.timeoutMs ?? 25000;
  let response = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers,
    body: JSON.stringify(baseBody),
  });

  // Fallback for OpenAI-compatible servers that do not support json_schema response_format
  if (response.status === 400 && baseBody.response_format) {
    const retryBody = { ...baseBody };
    delete retryBody.response_format;
    response = await fetch(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers,
      body: JSON.stringify(retryBody),
    });
  }

  if (!response.ok) throw new Error(`LLM request failed (${response.status})`);
  const payload = await response.json();
  const message = payload.choices?.[0]?.message?.content;
  const text = typeof message === "string"
    ? message
    : Array.isArray(message)
      ? message.map((part: { text?: string }) => part.text ?? "").join("")
      : "";
  if (!text.trim()) throw new Error("LLM returned empty output");
  return stripJsonFences(text);
}

async function callAnthropic(config: LlmConfig, req: LlmJsonRequest): Promise<string> {
  const baseUrl = trimTrailingSlash(config.baseUrl ?? "https://api.anthropic.com");
  const endpoint = /\/v1\/messages$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1/messages`;
  const systemPrompt = `${req.instructions}\n\nRespond with ONLY valid JSON matching this JSON schema:\n${JSON.stringify(req.schema)}`;

  const response = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(req.timeoutMs ?? 25000),
    headers: {
      "x-api-key": config.apiKey ?? "",
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: req.maxTokens ?? 1200,
      system: systemPrompt,
      messages: [{ role: "user", content: req.input }],
    }),
  });
  if (!response.ok) throw new Error(`Anthropic request failed (${response.status})`);
  const payload = await response.json();
  const parts = Array.isArray(payload.content) ? payload.content : [];
  const text = parts
    .filter((part: { type?: string }) => part.type === "text")
    .map((part: { text?: string }) => part.text ?? "")
    .join("");
  if (!text.trim()) throw new Error("Anthropic returned empty output");
  return stripJsonFences(text);
}

export async function llmJson(req: LlmJsonRequest, configOverride?: LlmConfig): Promise<string> {
  const config = configOverride ?? resolveLlmConfig();
  if (!config) throw new Error("No LLM provider configured");

  switch (config.provider) {
    case "gemini":
      return stripJsonFences(await geminiJson(config.apiKey ?? "", req.input, req.instructions, req.schema, config.model));
    case "openai":
      return callOpenAiResponses(config, req);
    case "openai-compatible":
      return callOpenAiCompatible(config, req);
    case "anthropic":
      return callAnthropic(config, req);
  }
}
