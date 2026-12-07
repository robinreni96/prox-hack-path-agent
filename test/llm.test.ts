import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("unified LLM connector supports OpenAI-compatible, Anthropic, Gemini, and OpenAI providers", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pathfolio-llm-"));
  process.env.PROFILE_DB = join(directory, "test.sqlite");
  const { getLlmProviderLabel, llmJson, resolveLlmConfig } = await import("../src/llm.ts");
  const { db } = await import("../src/store.ts");
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });

  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["ok"],
    properties: { ok: { type: "boolean" } },
  };

  // 1. Provider resolution & priority
  assert.equal(resolveLlmConfig({}), null);
  assert.equal(getLlmProviderLabel({}), "None configured");

  const localOllama = resolveLlmConfig({ LLM_BASE_URL: "http://localhost:11434/v1/", LLM_MODEL: "llama3.2" });
  assert.deepEqual(localOllama, {
    provider: "openai-compatible",
    apiKey: undefined,
    model: "llama3.2",
    baseUrl: "http://localhost:11434/v1",
  });
  assert.equal(getLlmProviderLabel({ LLM_BASE_URL: "http://localhost:11434/v1", LLM_MODEL: "llama3.2" }), "OpenAI-compatible (llama3.2)");

  const anthropicCfg = resolveLlmConfig({ ANTHROPIC_API_KEY: "ant-key", ANTHROPIC_MODEL: "claude-sonnet-4-20250514" });
  assert.equal(anthropicCfg?.provider, "anthropic");
  assert.equal(anthropicCfg?.model, "claude-sonnet-4-20250514");

  const explicitOverride = resolveLlmConfig({
    LLM_PROVIDER: "anthropic",
    GEMINI_API_KEY: "gem-key",
    ANTHROPIC_API_KEY: "ant-key",
  });
  assert.equal(explicitOverride?.provider, "anthropic");

  // 2. OpenAI-compatible call with 400 json_schema fallback + markdown fence stripping
  let calls = 0;
  const mock = t.mock.method(globalThis, "fetch", async (url: string | URL | Request, config?: RequestInit) => {
    calls++;
    assert.equal(String(url), "http://localhost:11434/v1/chat/completions");
    const headers = new Headers(config?.headers);
    assert.equal(headers.has("authorization"), false);
    const body = JSON.parse(String(config?.body));
    if (calls === 1) {
      assert.equal(body.response_format?.type, "json_schema");
      return new Response("response_format unsupported", { status: 400 });
    }
    assert.equal(body.response_format, undefined);
    return Response.json({
      choices: [{ message: { content: "```json\n{\"ok\": true}\n```" } }],
    });
  });

  const compatResult = await llmJson(
    { name: "ping", input: "hello", instructions: "Return ok.", schema },
    localOllama!,
  );
  assert.deepEqual(JSON.parse(compatResult), { ok: true });
  assert.equal(calls, 2);

  // 3. OpenAI-compatible with Bearer token
  mock.mock.mockImplementation(async (url: string | URL | Request, config?: RequestInit) => {
    assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
    const headers = new Headers(config?.headers);
    assert.equal(headers.get("authorization"), "Bearer or-key");
    return Response.json({ choices: [{ message: { content: "{\"ok\": true}" } }] });
  });
  const openRouterResult = await llmJson(
    { name: "ping", input: "hello", instructions: "Return ok.", schema },
    { provider: "openai-compatible", baseUrl: "https://openrouter.ai/api/v1", apiKey: "or-key", model: "openai/gpt-4o-mini" },
  );
  assert.deepEqual(JSON.parse(openRouterResult), { ok: true });

  // 4. Anthropic Messages API call
  mock.mock.mockImplementation(async (url: string | URL | Request, config?: RequestInit) => {
    assert.equal(String(url), "https://api.anthropic.com/v1/messages");
    const headers = new Headers(config?.headers);
    assert.equal(headers.get("x-api-key"), "ant-key");
    assert.equal(headers.get("anthropic-version"), "2023-06-01");
    return Response.json({ content: [{ type: "text", text: "{\"ok\": true}" }] });
  });
  const antResult = await llmJson(
    { name: "ping", input: "hello", instructions: "Return ok.", schema },
    anthropicCfg!,
  );
  assert.deepEqual(JSON.parse(antResult), { ok: true });

  // 5. Resume parsing works with non-Gemini standard LLM connector and keeps full experience list (>8 items)
  const { parseResume } = await import("../src/resume.ts");
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.LLM_BASE_URL = "http://localhost:11434/v1";
  process.env.LLM_MODEL = "llama3.2";
  const manyItems = Array.from({ length: 12 }, (_, i) => `Delivered milestone ${i + 1} with Node.js and PostgreSQL.`);
  mock.mock.mockImplementation(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items: manyItems }) } }],
  }));
  const parsed = await parseResume(Buffer.from("Work experience\nBuilt Node.js APIs.\nProjects\nPostgreSQL migrations."), "text/plain");
  assert.equal(parsed.source, "ai");
  assert.equal(parsed.experience.split("\n").length, 12);
  assert.match(parsed.experience, /^1\. Delivered milestone 1/);
  assert.match(parsed.experience, /12\. Delivered milestone 12/);
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;

  // 6. Local fallback extracts all skill-bearing experience items (>5 items, filters out non-skill fluff)
  const localResume = [
    "Work experience",
    "Acme Corp | 2020 - 2025",
    "- Collaborated closely with stakeholders across teams.",
    "- Built REST APIs with Python and FastAPI.",
    "- Migrated reporting queries to PostgreSQL.",
    "- Containerized microservices using Docker.",
    "- Built frontend dashboards with React and TypeScript.",
    "- Automated CI pipelines on AWS.",
    "- Maintained background workers in Node.js.",
    "- Optimized caching layer with Redis.",
    "Projects",
    "- Personal blog.",
    "- Shipped a Next.js portfolio with SQL analytics.",
  ].join("\n");
  const localParsed = await parseResume(Buffer.from(localResume), "text/plain");
  assert.equal(localParsed.source, "local");
  assert.match(localParsed.experience, /Work —\n1\. Built REST APIs with Python and FastAPI\./);
  assert.match(localParsed.experience, /7\. Optimized caching layer with Redis\./);
  assert.match(localParsed.experience, /Projects —\n1\. Shipped a Next\.js portfolio with SQL analytics\./);
  assert.doesNotMatch(localParsed.experience, /Collaborated closely with stakeholders/);
  assert.doesNotMatch(localParsed.experience, /Acme Corp/);
  assert.doesNotMatch(localParsed.experience, /Personal blog/);
});
