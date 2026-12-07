import express from "express";
import { accounts } from "./accounts.ts";
import { analyzeGaps, createGapSkill } from "./gaps.ts";
import { suggestGoals } from "./goals.ts";
import {
  allChecklistItemsDone, computeProgress, gapSignature,
  generateLearningPath, normalizePath, reconcileLearningPath,
} from "./path.ts";
import { parseResume, resumeTypes } from "./resume.ts";
import {
  db, deleteGapAnalysis, deleteLearningPath, levels, loadGapAnalysis, loadLearningPath,
  loadProfile, namedSkills, saveGapAnalysis, saveLearningPath, skills, type GapAnalysis, type Profile,
} from "./store.ts";

const skillIds = new Set(skills.map(skill => skill.id));

function stringList(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).map(item => typeof item === "string" ? item : "");
}

function parseForm(body: Record<string, unknown>, requireGoal = true) {
  const ids = stringList(body.skillId);
  const ratings = stringList(body.level);
  const profile: Profile = {
    experience: typeof body.experience === "string" ? body.experience.trim() : "",
    goal: typeof body.goal === "string" ? body.goal.trim() : "",
    skills: [],
  };
  const errors: string[] = [];
  const seen = new Set<number>();
  ids.forEach((raw, index) => {
    if (!raw) return;
    const id = Number(raw);
    const level = levels.find(value => value === ratings[index]);
    if (!skillIds.has(id)) {
      errors.push("Choose a listed skill and a level for each row.");
      return;
    }
    profile.skills.push({ id, level: level ?? "" });
    if (!level) errors.push("Choose a level for every selected skill.");
    if (seen.has(id)) errors.push("Choose each skill only once.");
    seen.add(id);
  });
  if (!profile.experience || profile.experience.length > 4000) {
    errors.push("Describe your experience in 1 to 4,000 characters.");
  }
  if (requireGoal && (!profile.goal || profile.goal.length > 1200)) {
    errors.push("Describe your goal in 1 to 1,200 characters.");
  }
  return { profile, errors: [...new Set(errors)] };
}

const app = express();
app.set("view engine", "ejs");
app.locals.catalog = skills;
app.locals.levels = levels;
app.use("/assets", express.static("public"));
app.use(express.urlencoded({ extended: false, limit: "24kb" }));

app.use(accounts);

const levelRank: Record<string, number> = { Advanced: 0, Intermediate: 1, Beginner: 2 };

app.get("/", (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  const start = req.query.start;
  if (profile && !profile.goal && !start) return res.redirect("/profile/goal");
  if (profile && profile.goal && start !== "resume" && start !== "manual") {
    const ratedSkills = namedSkills(profile.skills).toSorted((a, b) =>
      (levelRank[a.level] ?? 3) - (levelRank[b.level] ?? 3) || a.name.localeCompare(b.name));
    const counts = { Advanced: 0, Intermediate: 0, Beginner: 0 };
    for (const skill of ratedSkills) {
      if (skill.level in counts) counts[skill.level as keyof typeof counts]++;
    }
    return res.render("dashboard", { profile, ratedSkills, counts, saved: req.query.saved === "1" });
  }
  if (!profile && start !== "resume" && start !== "manual") {
    return res.render("welcome", { reset: req.query.reset === "1" });
  }
  res.render("profile", {
    profile: profile ?? { skills: [], experience: "", goal: "" },
    showImport: start === "resume" || Boolean(profile),
    saved: Boolean(profile && req.query.saved === "1"), errors: [],
  });
});

app.get("/api/profile", (_req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile) return res.status(404).json({ error: "Complete your learner profile first." });
  res.json({ ...profile, skills: namedSkills(profile.skills) });
});

app.get("/profile/reset", (_req, res) => res.render("reset"));
app.post("/profile/reset", (req, res) => {
  if (req.body?.confirm !== "reset") return res.status(400).send("Confirm the profile reset.");
  db.prepare("DELETE FROM learner_profiles WHERE account_id=?").run(res.locals.user.id);
  deleteGapAnalysis(res.locals.user.id);
  deleteLearningPath(res.locals.user.id);
  res.redirect(303, "/?reset=1");
});

async function ensureGapAnalysis(accountId: string, profile: Profile) {
  const existing = loadGapAnalysis(accountId);
  if (existing && existing.goal === profile.goal) return existing;
  const fresh = await analyzeGaps(profile);
  saveGapAnalysis(accountId, fresh);
  return fresh;
}

app.get("/api/gaps", async (_req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.status(404).json({ error: "Complete your learner profile and goal first." });
  res.json(await ensureGapAnalysis(res.locals.user.id, profile));
});

app.get("/profile/gaps", async (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile) return res.redirect("/");
  if (!profile.goal) return res.redirect("/profile/goal");
  const analysis = await ensureGapAnalysis(res.locals.user.id, profile);
  res.render("gaps", { profile, analysis, error: "", refreshed: req.query.refreshed === "1" });
});

app.post("/profile/gaps/refresh", async (_req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.redirect(303, "/");
  const fresh = await analyzeGaps(profile);
  saveGapAnalysis(res.locals.user.id, fresh);
  res.redirect(303, "/profile/gaps?refreshed=1");
});

app.post("/profile/gaps/add", async (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.redirect(303, "/");
  const analysis = await ensureGapAnalysis(res.locals.user.id, profile);
  const rawSkillId = typeof req.body?.skillId === "string" ? req.body.skillId.trim() : "";
  const skillId = rawSkillId ? Number(rawSkillId) : null;
  const customSkill = typeof req.body?.customSkill === "string" ? req.body.customSkill : "";
  const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
  const added = createGapSkill(skillId !== null && Number.isInteger(skillId) ? skillId : null, customSkill, reason);
  if (!added) {
    return res.status(422).render("gaps", {
      profile, analysis, refreshed: false, error: "Choose a skill from the catalog or enter a skill name.",
    });
  }
  if (analysis.missing.some(item => item.name.toLowerCase() === added.name.toLowerCase())) {
    return res.status(422).render("gaps", {
      profile, analysis, refreshed: false, error: `${added.name} is already in your gap list.`,
    });
  }
  analysis.missing.push(added);
  saveGapAnalysis(res.locals.user.id, analysis);
  res.redirect(303, "/profile/gaps");
});

app.post("/profile/gaps/remove", (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.redirect(303, "/");
  const analysis = loadGapAnalysis(res.locals.user.id);
  const target = typeof req.body?.name === "string" ? req.body.name.trim().toLowerCase() : "";
  if (analysis && target) {
    analysis.missing = analysis.missing.filter(item => item.name.toLowerCase() !== target);
    saveGapAnalysis(res.locals.user.id, analysis);
  }
  res.redirect(303, "/profile/gaps");
});

async function ensureLearningPath(accountId: string, profile: Profile, analysis: GapAnalysis) {
  const saved = loadLearningPath(accountId);
  const existing = saved ? normalizePath(saved) : undefined;
  const signature = gapSignature(analysis);
  if (existing && existing.goal === profile.goal && existing.gapSignature === signature) return existing;
  const fresh = await generateLearningPath(profile, analysis);
  const reason = existing
    ? (existing.goal !== profile.goal ? "Your learning goal changed." : "Your gap list changed.")
    : "Initial learning path created.";
  const reconciled = reconcileLearningPath(existing, fresh, reason);
  saveLearningPath(accountId, reconciled);
  return reconciled;
}

app.get("/api/path", async (_req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.status(404).json({ error: "Complete your learner profile and goal first." });
  const analysis = await ensureGapAnalysis(res.locals.user.id, profile);
  const path = await ensureLearningPath(res.locals.user.id, profile, analysis);
  res.json({ ...path, progress: computeProgress(path) });
});

app.get("/profile/path", async (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile) return res.redirect("/");
  if (!profile.goal) return res.redirect("/profile/goal");
  const analysis = await ensureGapAnalysis(res.locals.user.id, profile);
  const path = await ensureLearningPath(res.locals.user.id, profile, analysis);
  const progress = computeProgress(path);
  const openSection = typeof req.query.open === "string" ? req.query.open : "";
  res.render("path", { profile, path, progress, openSection, refreshed: req.query.refreshed === "1", error: "" });
});

app.post("/profile/path/refresh", async (_req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile || !profile.goal) return res.redirect(303, "/");
  const analysis = await ensureGapAnalysis(res.locals.user.id, profile);
  const existing = loadLearningPath(res.locals.user.id);
  const fresh = await generateLearningPath(profile, analysis);
  const reconciled = reconcileLearningPath(existing, fresh, "Learning path regenerated.");
  saveLearningPath(res.locals.user.id, reconciled);
  res.redirect(303, "/profile/path?refreshed=1");
});

app.post("/profile/path/steps/:stepId/check", (req, res) => {
  const saved = loadLearningPath(res.locals.user.id);
  if (!saved) return res.redirect(303, "/profile/path");
  const path = normalizePath(saved);
  const step = path.steps.find(item => item.id === req.params.stepId);
  const kind = req.body?.kind === "practice" ? "practice" : req.body?.kind === "learn" ? "learn" : "";
  const itemId = typeof req.body?.itemId === "string" ? req.body.itemId.trim() : "";
  if (step && kind && itemId) {
    const list = kind === "learn" ? (step.learnItems ?? []) : (step.practiceItems ?? []);
    const target = list.find(item => item.id === itemId);
    if (target) {
      target.done = req.body?.done === "1" ? true : req.body?.done === "0" ? false : !target.done;
      if (!target.done && step.status === "done") {
        step.status = "todo";
        step.completedAt = null;
      }
      saveLearningPath(res.locals.user.id, path);
    }
  }
  const openParam = step ? `?open=${encodeURIComponent(step.id)}` : "";
  res.redirect(303, `/profile/path${openParam}#${step ? step.id : ""}`);
});

app.post("/profile/path/steps/:stepId", (req, res) => {
  const saved = loadLearningPath(res.locals.user.id);
  const profile = loadProfile(res.locals.user.id);
  if (!saved || !profile) return res.redirect(303, "/profile/path");
  const path = normalizePath(saved);
  const step = path.steps.find(item => item.id === req.params.stepId);
  if (step) {
    const nextStatus = req.body?.status === "todo" ? "todo" : "done";
    if (nextStatus === "done" && !allChecklistItemsDone(step)) {
      return res.status(422).render("path", {
        profile, path, progress: computeProgress(path), openSection: "", refreshed: false,
        error: `Complete every item in Things to learn and Hands-on practice for ${step.skill} before marking the step done.`,
      });
    }
    step.status = nextStatus;
    if (nextStatus === "done") {
      step.completedAt = new Date().toISOString();
      if (typeof req.body?.evidence === "string") {
        step.evidence = req.body.evidence.trim().slice(0, 240);
      }
    } else {
      step.completedAt = null;
    }
    saveLearningPath(res.locals.user.id, path);
  }
  res.redirect(303, "/profile/path");
});

app.post("/profile/path/dismiss-changes", (_req, res) => {
  const path = loadLearningPath(res.locals.user.id);
  if (path && path.lastChange) {
    path.lastChange = null;
    saveLearningPath(res.locals.user.id, path);
  }
  res.redirect(303, "/profile/path");
});

app.post("/profile/suggestions", async (req, res) => {
  const { profile } = parseForm(req.body ?? {});
  const saved = loadProfile(res.locals.user.id);
  if (saved && !req.body?.skillId && !req.body?.experience) {
    profile.skills = saved.skills;
    profile.experience = saved.experience;
  }
  if (!profile.skills.length && !profile.experience) return res.status(422).json({ error: "Add a skill or describe your experience first." });
  if (profile.experience.length > 4000 || profile.goal.length > 1200 || profile.skills.length > skills.length) return res.sendStatus(400);
  res.json(await suggestGoals(profile));
});

app.post("/profile/import", express.raw({ type: resumeTypes, limit: "5mb" }), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const type = req.is(resumeTypes);
  if (!type || !Buffer.isBuffer(req.body)) {
    res.status(415).json({ error: "Choose a PDF, DOCX, or plain text résumé." });
    return;
  }
  try {
    const draft = await parseResume(req.body, type);
    res.json(draft);
  } catch {
    res.status(422).json({ error: "Couldn’t read the résumé text. Try a text-based PDF, DOCX, or TXT file." });
  }
});

app.get("/profile/goal", (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile) return res.redirect("/");
  res.render("goal", { profile, saved: req.query.saved === "1" && Boolean(profile.goal), error: "" });
});

app.post("/profile/goal", (req, res) => {
  const profile = loadProfile(res.locals.user.id);
  if (!profile) return res.redirect(303, "/");
  const goal = typeof req.body?.goal === "string" ? req.body.goal.trim() : "";
  if (!goal || goal.length > 1200) return res.status(422).render("goal", {
    profile: { ...profile, goal }, saved: false, error: "Enter a learning goal of up to 1,200 characters.",
  });
  db.prepare("UPDATE learner_profiles SET profile=json_set(profile,'$.goal',?) WHERE account_id=?").run(goal, res.locals.user.id);
  res.redirect(303, "/?saved=1");
});

app.post(["/profile", "/profile/experience"], (req, res) => {
  const firstStep = req.path === "/profile/experience";
  const { profile, errors } = parseForm(req.body ?? {}, !firstStep);
  if (errors.length) {
    res.status(422).set("Cache-Control", "no-store").render("profile", { profile, errors, saved: false, showImport: true });
    return;
  }
  if (firstStep) profile.goal = loadProfile(res.locals.user.id)?.goal ?? "";
  db.prepare(`INSERT INTO learner_profiles (account_id, profile) VALUES (?, ?)
    ON CONFLICT(account_id) DO UPDATE SET profile = excluded.profile`).run(res.locals.user.id, JSON.stringify(profile));
  deleteGapAnalysis(res.locals.user.id);
  res.redirect(303, firstStep ? "/profile/goal" : "/?saved=1");
});

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, host, error => {
  if (error) throw error;
  const address = server.address();
  if (address && typeof address === "object") {
    const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
    console.log(`Pathfolio is running at http://${displayHost}:${address.port}`);
  }
});
