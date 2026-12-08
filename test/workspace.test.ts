import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import test from "node:test";

test("account onboarding, profile isolation, management and reset", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pathfolio-test-"));
  const env = {
    ...process.env,
    PORT: "0",
    PROFILE_DB: join(dir, "test.sqlite"),
    LLM_PROVIDER: "",
    LLM_BASE_URL: "",
    LLM_API_KEY: "",
    LLM_MODEL: "",
    OPENAI_API_KEY: "",
    GEMINI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  };
  const server = spawn(process.execPath, ["src/server.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exit = once(server, "exit");
      server.kill();
      await exit;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const output = createInterface({ input: server.stdout });
  const [line] = await Promise.race([once(output, "line"), once(server, "exit").then(() => { throw Error("Server failed to start"); })]);
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  const get = (path: string, cookie = "") => fetch(base + path, { headers: { cookie }, redirect: "manual" });
  const post = (path: string, form: Record<string, string>, cookie = "") => fetch(base + path, {
    method: "POST", headers: { cookie }, body: new URLSearchParams(form), redirect: "manual",
  });
  const cookieFrom = (r: Response) => {
    assert.equal(r.status, 303);
    return r.headers.getSetCookie().find(value => value.startsWith("pathfolio_session="))!.split(";")[0];
  };
  const password = randomUUID();
  execFileSync(process.execPath, ["src/make-admin.ts", "admin"], { env: { ...env, PATHFOLIO_ADMIN_PASSWORD: password } });
  const admin = cookieFrom(await post("/login", { username: "admin", password }));
  const newUser = "/admin/users/new";
  assert.doesNotMatch(await (await get("/login")).text(), /register|Create an account/i);
  assert.equal((await get("/register")).status, 404);
  assert.equal((await post("/register", { username: "alice", password })).status, 404);
  assert.equal((await post(newUser, { username: "alice", password })).headers.get("location"), "/login");
  assert.match(await (await get("/admin", admin)).text(), /Create learner/);
  assert.match(await (await get(newUser, admin)).text(), /autocomplete="new-password"/);
  assert.equal((await post(newUser, { username: "Bob", password: "short" }, admin)).status, 422);
  assert.equal((await post(newUser, { username: "Bob", password, role: "admin" }, admin)).status, 303);
  assert.equal((await post(newUser, { username: "BOB", password }, admin)).status, 409);
  assert.equal((await post(newUser, { username: "alice@example.test", password }, admin)).status, 303);
  assert.equal((await get("/")).headers.get("location"), "/login");
  assert.equal((await get("/api/profile")).status, 401);

  const legacy = randomUUID();
  const prior = { skills: [{ id: 75, level: "Unrated" }], experience: "Built Python services.", goal: "Study SQL." };
  const db = new DatabaseSync(env.PROFILE_DB);
  db.prepare("INSERT INTO profiles VALUES (?,?)").run(legacy, JSON.stringify(prior));
  const alice = cookieFrom(await post("/login", { email: "alice@example.test", password }, "learner=" + legacy));
  const bob = cookieFrom(await post("/login", { username: "Bob", password }, "learner=" + legacy));
  assert.equal((await (await get("/api/profile", alice)).json()).goal, prior.goal);
  assert.equal((await get("/api/profile", bob)).status, 404);
  assert.match(await (await get("/", bob)).text(), /Import a résumé/);
  assert.doesNotMatch(await (await get("/?start=manual", bob)).text(), /name="goal"/);
  assert.match(await (await get("/?start=resume", bob)).text(), /type="file"/);

  const file = "Work experience\nBuilt Python services.\nProjects\nShipped a SQL reporting tool.\nLearning goal: Learn Docker.";
  const draft = await (await fetch(base + "/profile/import", {
    method: "POST", headers: { cookie: bob, "Content-Type": "text/plain" }, body: file,
  })).json();
  assert.match(draft.experience, /Work —\n1\. Built Python services/);
  assert.match(draft.experience, /Projects —\n1\. Shipped a SQL reporting tool/);
  assert.deepEqual(draft.skills, [{ id: 92 }, { id: 75 }]);
  const form = { skillId: "75", level: "Intermediate", experience: draft.experience, goal: "Build an API." };
  assert.equal((await post("/profile", { ...form, level: "" }, bob)).status, 422);
  assert.equal((await (await post("/profile/suggestions", form, bob)).json()).source, "examples");
  assert.equal((await post("/profile/experience", { ...form, goal: "" }, bob)).headers.get("location"), "/profile/goal");
  assert.equal((await (await get("/api/profile", bob)).json()).experience, draft.experience);
  assert.match(await (await get("/profile/goal", bob)).text(), /Suggest learning goals/);
  const savedGoal = await post("/profile/goal", { goal: form.goal }, bob);
  assert.equal(savedGoal.status, 303);
  assert.equal(savedGoal.headers.get("location"), "/?saved=1");
  const dashboard = await (await get("/?saved=1", bob)).text();
  assert.match(dashboard, /Skill <em>profile\.<\/em>/);
  assert.match(dashboard, /Profile saved/);
  assert.match(dashboard, /Python/);
  assert.match(dashboard, /Intermediate/);
  assert.match(dashboard, /Build an API\./);
  assert.match(dashboard, /\/profile\/gaps/);

  const gapsPage = await (await get("/profile/gaps", bob)).text();
  assert.match(gapsPage, /Gap <em>analysis\.<\/em>/);
  assert.match(gapsPage, /API/);
  assert.equal((await post("/profile/gaps/add", { skillId: "13", reason: "Containerize the API." }, bob)).status, 303);
  assert.equal((await post("/profile/gaps/add", { customSkill: "Pydantic", reason: "Request validation." }, bob)).status, 303);
  assert.equal((await post("/profile/gaps/add", { customSkill: "pydantic" }, bob)).status, 422);
  let gapData = await (await get("/api/gaps", bob)).json();
  assert.ok(gapData.missing.some((s: { name: string }) => s.name === "Docker"));
  assert.ok(gapData.missing.some((s: { name: string }) => s.name === "Pydantic"));
  assert.equal((await post("/profile/gaps/remove", { name: "Pydantic" }, bob)).status, 303);
  gapData = await (await get("/api/gaps", bob)).json();
  assert.ok(!gapData.missing.some((s: { name: string }) => s.name === "Pydantic"));
  assert.equal((await post("/profile/gaps/refresh", {}, bob)).headers.get("location"), "/profile/gaps?refreshed=1");

  const pathPage = await (await get("/profile/path", bob)).text();
  assert.match(pathPage, /Learning <em>path\.<\/em>/);
  assert.match(pathPage, /Up next/);
  assert.match(pathPage, /Things to learn/);
  assert.match(pathPage, /Hands-on practice/);
  assert.doesNotMatch(pathPage, /Complete &amp; move to next/);
  const initialPath = await (await get("/api/path", bob)).json();
  assert.ok(initialPath.steps.length > 0);
  const firstStep = initialPath.steps[0];
  // Cannot complete step before all checklist items are checked
  assert.equal((await post(`/profile/path/steps/${firstStep.id}`, { status: "done" }, bob)).status, 422);
  for (const item of firstStep.learnItems) {
    assert.equal((await post(`/profile/path/steps/${firstStep.id}/check`, { kind: "learn", itemId: item.id, done: "1" }, bob)).status, 303);
  }
  for (const item of firstStep.practiceItems) {
    assert.equal((await post(`/profile/path/steps/${firstStep.id}/check`, { kind: "practice", itemId: item.id, done: "1" }, bob)).status, 303);
  }
  assert.match(await (await get("/profile/path", bob)).text(), /Complete &amp; move to next/);
  assert.equal((await post(`/profile/path/steps/${firstStep.id}`, { status: "done", evidence: "Shipped demo endpoint" }, bob)).status, 303);
  const afterDone = await (await get("/api/path", bob)).json();
  assert.equal(afterDone.progress.completed, 1);
  assert.equal(afterDone.steps[0].evidence, "Shipped demo endpoint");
  assert.equal((await post("/profile/gaps/add", { skillId: "13", reason: "Package the API." }, bob)).status, 303);
  const updatedPathPage = await (await get("/profile/path", bob)).text();
  assert.match(updatedPathPage, /Path updated/);
  assert.match(updatedPathPage, /Progress preserved/);
  const updatedPath = await (await get("/api/path", bob)).json();
  assert.ok(updatedPath.steps.some((step: { skill: string }) => step.skill === "Docker"));
  assert.ok(updatedPath.lastChange.carriedOver.includes(firstStep.skill));
  assert.ok(updatedPath.lastChange.added.includes("Docker"));
  assert.equal((await post("/profile/path/dismiss-changes", {}, bob)).status, 303);
  assert.equal((await (await get("/api/path", bob)).json()).lastChange, null);
  assert.equal((await post("/profile/path/refresh", {}, bob)).headers.get("location"), "/profile/path?refreshed=1");
  const context = await (await get("/api/profile", bob)).json();
  assert.deepEqual(context.skills, [{ id: 75, name: "Python", level: "Intermediate" }]);
  assert.equal(context.experience, draft.experience);
  assert.equal(context.goal, form.goal);
  assert.equal((await get("/admin", bob)).status, 403);

  assert.equal((await get(newUser, bob)).status, 403);
  assert.equal((await post(newUser, { username: "charlie", password }, bob)).status, 403);
  assert.equal((await get("/admin", admin)).status, 200);
  assert.equal((await post("/admin/settings/ai", { ai: "disable" }, alice)).status, 403);
  assert.equal((await post("/admin/settings/ai", { ai: "invalid" }, admin)).status, 400);
  assert.equal((await post("/admin/settings/ai", { ai: "disable" }, admin)).status, 303);
  assert.match(await (await get("/admin", admin)).text(), /Enable AI \/ LLM features/);
  assert.equal((await post("/admin/settings/ai", { ai: "enable" }, admin)).status, 303);
  assert.match(await (await get("/admin", admin)).text(), /Disable AI \/ LLM features/);
  const bobId = db.prepare("SELECT id FROM accounts WHERE email=?").get("bob")!.id;
  db.close();
  const userPath = "/admin/users/" + bobId;
  assert.equal((await post(userPath + "/access", { access: "disable" }, alice)).status, 403);
  assert.equal((await post(userPath + "/edit", { name: "Robert", username: "robert" }, admin)).status, 303);
  assert.equal((await post(userPath + "/access", { access: "disable" }, admin)).status, 303);
  assert.equal((await get("/api/profile", bob)).status, 401);
  const credentials = { username: "robert", password };
  assert.equal((await post("/login", credentials)).status, 401);
  assert.equal((await post(userPath + "/access", { access: "enable" }, admin)).status, 303);
  assert.equal((await get("/api/profile", bob)).status, 401);
  const fresh = cookieFrom(await post("/login", credentials));
  assert.equal((await (await get("/api/profile", fresh)).json()).goal, form.goal);
  assert.equal((await post("/profile/reset", {}, fresh)).status, 400);
  assert.equal((await post("/profile/reset", { confirm: "reset" }, fresh)).status, 303);
  assert.equal((await get("/api/profile", fresh)).status, 404);
  assert.equal((await (await get("/api/profile", alice)).json()).goal, prior.goal);
  await post("/logout", {}, fresh);
  assert.equal((await get("/api/profile", fresh)).status, 401);
  assert.equal((await post(userPath + "/delete", {}, alice)).status, 403);
  assert.equal((await post(userPath + "/delete", {}, admin)).status, 303);
  assert.equal((await post("/login", credentials)).status, 401);
  assert.doesNotMatch(await (await get("/admin", admin)).text(), /Robert/);
});
