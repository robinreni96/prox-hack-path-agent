import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("gap analysis traverses the skill graph and falls back gracefully when AI fails", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pathfolio-gaps-"));
  process.env.PROFILE_DB = join(directory, "test.sqlite");
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const { analyzeGaps, createGapSkill, graphGapAnalysis } = await import("../src/gaps.ts");
  const { db } = await import("../src/store.ts");
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });

  const profile = {
    skills: [{ id: 75, level: "Intermediate" }, { id: 92, level: "Beginner" }],
    experience: "1. Built Python scripts and SQL reports.",
    goal: "Build a full-stack Next.js and PostgreSQL web app.",
  };

  const graph = graphGapAnalysis(profile);
  assert.equal(graph.source, "graph");
  assert.deepEqual(graph.missing.map(s => s.name), ["JavaScript", "Node.js", "Next.js", "PostgreSQL"]);
  assert.equal(graph.missing.find(s => s.name === "Next.js")?.parentName, "Node.js");
  assert.deepEqual(graph.covered.map(s => s.name), ["SQL"]);

  const custom = createGapSkill(null, "ChromaDB", "Vector store for RAG");
  assert.deepEqual(custom, { id: null, name: "ChromaDB", parentName: null, reason: "Vector store for RAG", origin: "custom" });
  const catalogResolved = createGapSkill(null, "fastapi", "");
  assert.equal(catalogResolved?.id, 430);
  assert.equal(catalogResolved?.parentName, "Python");

  process.env.GEMINI_API_KEY = "gemini-fixture";
  process.env.GEMINI_MODEL = "gemini/test-flash";
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            missing: [
              { id: 75, name: "Python", reason: "Should be filtered since already owned." },
              { id: 7, name: "JavaScript", reason: "Core language required for Node.js and Next.js." },
              { id: 113, name: "Next.js", reason: "Target full-stack framework in your goal." },
              { id: null, name: "Prisma", reason: "Type-safe ORM for PostgreSQL." },
            ],
          }),
        }],
      },
    }],
  }));

  const aiResult = await analyzeGaps(profile);
  assert.equal(aiResult.source, "ai");
  assert.deepEqual(aiResult.missing.map(s => s.name), ["JavaScript", "Next.js", "Prisma"]);
  assert.equal(aiResult.missing[0].origin, "graph");
  assert.equal(aiResult.missing[2].origin, "ai");

  mock.mock.mockImplementation(async () => new Response(null, { status: 500 }));
  const fallback = await analyzeGaps(profile);
  assert.equal(fallback.source, "graph");
  assert.deepEqual(fallback.missing.map(s => s.name), ["JavaScript", "Node.js", "Next.js", "PostgreSQL"]);
});
