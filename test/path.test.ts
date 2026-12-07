import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("learning path orders prerequisites first and falls back cleanly on AI failure", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pathfolio-path-"));
  process.env.PROFILE_DB = join(directory, "test.sqlite");
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const { allChecklistItemsDone, buildGraphPath, computeProgress, generateLearningPath, reconcileLearningPath } = await import("../src/path.ts");
  const { db } = await import("../src/store.ts");
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });

  const profile = {
    skills: [{ id: 75, level: "Intermediate" }],
    experience: "1. Built Python APIs.",
    goal: "Build a Next.js web app.",
  };
  const analysis = {
    goal: profile.goal,
    source: "graph" as const,
    covered: [],
    missing: [
      { id: 113, name: "Next.js", parentName: "Node.js", reason: "Target framework.", origin: "graph" as const },
      { id: 33, name: "Node.js", parentName: "JavaScript", reason: "Runtime for Next.js.", origin: "graph" as const },
      { id: 7, name: "JavaScript", parentName: null, reason: "Language foundation.", origin: "graph" as const },
      { id: null, name: "CustomOnlyTool", parentName: null, reason: "Not in skill graph.", origin: "custom" as const },
    ],
  };

  const graphPath = buildGraphPath(profile, analysis);
  assert.equal(graphPath.source, "graph");
  assert.deepEqual(graphPath.steps.map(step => step.skill), ["JavaScript", "Node.js", "Next.js"]);
  assert.equal(graphPath.steps[2].parentSkill, "Node.js");
  assert.ok(graphPath.steps[0].learnItems?.some(item => /Closures/i.test(item.text)));
  assert.ok(graphPath.steps[2].learnItems?.some(item => /App Router/i.test(item.text)));
  assert.ok(graphPath.steps.every(step => (step.learnItems?.length ?? 0) >= 5 && (step.practiceItems?.length ?? 0) >= 4));
  assert.equal(allChecklistItemsDone(graphPath.steps[0]), false);

  process.env.GEMINI_API_KEY = "gemini-fixture";
  process.env.GEMINI_MODEL = "gemini/test-flash";
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            summary: "Bridge from Python to JavaScript, Node.js, and Next.js in three focused steps.",
            steps: [
              {
                skill: "JavaScript",
                title: "Core JavaScript syntax and async patterns",
                learnItems: ["ES modules and closures", "Promises and async/await", "Array and object transforms"],
                practiceItems: ["Port a Python CLI script to JavaScript", "Write unit tests for async helpers"],
                estimatedHours: 6,
              },
              {
                skill: "Node.js",
                title: "Node.js runtime and HTTP servers",
                learnItems: ["npm scripts and package.json", "Built-in fs and http modules", "Request routing and middleware"],
                practiceItems: ["Build a JSON API endpoint in Node.js", "Add request validation and error handling"],
                estimatedHours: 5,
              },
              {
                skill: "Next.js",
                title: "App Router pages and server actions",
                learnItems: ["File-based App Router layouts", "Server vs client components", "Form mutations with server actions"],
                practiceItems: ["Ship a small full-stack tracker in Next.js", "Deploy and test production build"],
                estimatedHours: 8,
              },
            ],
          }),
        }],
      },
    }],
  }));

  const aiPath = await generateLearningPath(profile, analysis);
  assert.equal(aiPath.source, "ai");
  assert.deepEqual(aiPath.steps.map(step => step.skill), ["JavaScript", "Node.js", "Next.js"]);
  assert.equal(aiPath.steps[1].parentSkill, "JavaScript");
  assert.equal(aiPath.steps[2].estimatedHours, 8);
  assert.equal(aiPath.steps[0].learnItems?.length, 3);
  assert.equal(aiPath.steps[0].practiceItems?.length, 2);

  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const fallback = await generateLearningPath(profile, analysis);
  assert.equal(fallback.source, "graph");
  assert.deepEqual(fallback.steps.map(step => step.skill), ["JavaScript", "Node.js", "Next.js"]);

  // Progress check: mark step 1 done, verify Up Next advances
  fallback.steps[0].status = "done";
  fallback.steps[0].evidence = "Ported CLI script to JS";
  const progress = computeProgress(fallback);
  assert.equal(progress.completed, 1);
  assert.equal(progress.total, 3);
  assert.equal(progress.nextStep?.skill, "Node.js");
  assert.equal(progress.nextStepIndex, 2);
  assert.equal(progress.allDone, false);

  // Path change reconciliation: remove Next.js, add TypeScript -> preserves JavaScript completion
  const updatedAnalysis = {
    ...analysis,
    missing: [
      { id: 7, name: "JavaScript", parentName: null, reason: "Language foundation.", origin: "graph" as const },
      { id: 26, name: "TypeScript", parentName: "JavaScript", reason: "Typed JS.", origin: "custom" as const },
      { id: 33, name: "Node.js", parentName: "JavaScript", reason: "Runtime.", origin: "graph" as const },
    ],
  };
  const nextPath = buildGraphPath(profile, updatedAnalysis);
  const reconciled = reconcileLearningPath(fallback, nextPath, "Your gap list changed.");
  assert.equal(reconciled.steps[0].status, "done");
  assert.equal(reconciled.steps[0].evidence, "Ported CLI script to JS");
  assert.deepEqual(reconciled.lastChange?.carriedOver, ["JavaScript"]);
  assert.deepEqual(reconciled.lastChange?.added, ["TypeScript"]);
  assert.deepEqual(reconciled.lastChange?.removed, ["Next.js"]);
  assert.equal(computeProgress(reconciled).nextStep?.skill, "TypeScript");
});
