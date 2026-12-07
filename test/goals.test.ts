import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("goal suggestions accept complete model output and recover from failed or invalid responses", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pathfolio-goals-"));
  process.env.PROFILE_DB = join(directory, "test.sqlite");
  delete process.env.GEMINI_API_KEY;
  process.env.OPENAI_API_KEY = "fixture";
  const { suggestGoals } = await import("../src/goals.ts");
  const { db, setAiEnabled } = await import("../src/store.ts");
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });
  const profile = { skills: [{ id: 75, level: "Intermediate" }], experience: "Built invoice software.", goal: "" };
  const suggestions = ["Build a tested Python invoice API.", "Deploy an invoice worker.", "Port invoice validation to Node.js."];
  const mock = t.mock.method(globalThis, "fetch", async (_url: string | URL | Request, config?: RequestInit) => {
    const request = JSON.parse(String(config?.body));
    assert.match(request.input, /Python/);
    assert.match(request.input, /Built invoice software/);
    return Response.json({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ suggestions }) }] }] });
  });
  assert.deepEqual(await suggestGoals(profile), { source: "ai", suggestions });
  mock.mock.mockImplementation(async () => Response.json({ output: [] }));
  assert.equal((await suggestGoals(profile)).source, "examples");
  mock.mock.mockImplementation(async () => { throw new Error("Provider unavailable"); });
  assert.equal((await suggestGoals(profile)).source, "examples");

  process.env.GEMINI_API_KEY = "gemini-fixture";
  process.env.GEMINI_MODEL = "gemini/test-flash";
  mock.mock.mockImplementation(async (url: string | URL | Request, config?: RequestInit) => {
    assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models/test-flash:generateContent");
    const headers = new Headers(config?.headers);
    assert.equal(headers.get("x-goog-api-key"), "gemini-fixture");
    assert.equal(headers.has("authorization"), false);
    const request = JSON.parse(String(config?.body));
    assert.match(request.contents[0].parts[0].text, /Built invoice software/);
    return Response.json({ candidates: [{ content: { parts: [
      { thought: true, text: "thinking" }, { text: JSON.stringify({ suggestions }) },
    ] } }] });
  });
  assert.deepEqual(await suggestGoals(profile), { source: "ai", suggestions });

  const { parseResume } = await import("../src/resume.ts");
  process.env.GEMINI_MODEL = "models/test-flash";
  mock.mock.mockImplementation(async (url: string | URL | Request) => {
    assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models/test-flash:generateContent");
    return Response.json({ candidates: [{ content: { parts: [
      { text: JSON.stringify(["1. Developed RAG engine with Python and ChromaDB.", "Developed API backend with FastAPI and Pydantic."]) },
    ] } }] });
  });
  const parsed = await parseResume(Buffer.from("Work experience\nBuilt Python RAG engine.\nProjects\nFastAPI backend."), "text/plain");
  assert.equal(parsed.source, "gemini");
  assert.equal(parsed.experience, "1. Developed RAG engine with Python and ChromaDB.\n2. Developed API backend with FastAPI and Pydantic.");

  setAiEnabled(false);
  assert.equal((await suggestGoals(profile)).source, "examples");
  assert.equal((await parseResume(Buffer.from("Work experience\nBuilt Python RAG engine."), "text/plain")).source, "local");
  setAiEnabled(true);

  mock.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  assert.equal((await suggestGoals(profile)).source, "examples");
});
