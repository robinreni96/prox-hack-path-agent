import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hashPassword, matchesPassword, validNewPassword, validUsername } from "./credentials.ts";
import express from "express";
import { getLlmProviderLabel, isLlmAvailable } from "./llm.ts";
import { db, isAiEnabled, setAiEnabled, type Account } from "./store.ts";

const duration = 7 * 86400_000;
const sessionHash = (token: string) => createHash("sha256").update(token).digest("hex");
const secretOptions = { httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production" };
function sessionKey(req: express.Request) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)pathfolio_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token && sessionHash(token);
}
export const accounts = express.Router();

accounts.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method === "POST") {
    const origin = req.get("origin");
    if (req.get("sec-fetch-site") === "cross-site" || (origin && origin !== req.protocol + "://" + req.get("host"))) {
      res.status(403).send("Return to your workspace to submit this form.");
      return;
    }
  }
  const key = sessionKey(req);
  res.locals.user = key && db.prepare(`SELECT a.id, a.name, a.email, a.role FROM accounts a JOIN sessions s ON s.account_id=a.id
    WHERE s.token_hash=? AND s.expires>? AND a.active=1`).get(key, Date.now());
  res.locals.aiActive = isLlmAvailable();
  next();
});

function startSession(req: express.Request, res: express.Response, id: string) {
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM sessions WHERE expires<=? OR token_hash=?").run(Date.now(), sessionKey(req) ?? "");
  db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(sessionHash(token), id, Date.now() + duration);
  res.cookie("pathfolio_session", token, { ...secretOptions, maxAge: duration });
}

function signInName(body: Record<string, unknown> | undefined) {
  const value = body?.username ?? body?.email;
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

accounts.all("/register", (_req, res) => res.sendStatus(404));
accounts.get("/login", (_req, res) => {
  if (res.locals.user) return res.redirect("/");
  res.render("auth", { error: "", username: "" });
});

accounts.post("/login", async (req, res) => {
  if (res.locals.user) return res.redirect(303, "/");
  const username = signInName(req.body);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!validUsername(username) || !password || password.length > 256) {
    return res.status(422).render("auth", { error: "Enter your username and password.", username });
  }
  const row = db.prepare("SELECT id,password_hash,role FROM accounts WHERE email=? AND active=1").get(username);
  const valid = await matchesPassword(password, String(row?.password_hash ?? "unused." + "00".repeat(64)));
  if (!valid || !row) {
    return res.status(401).render("auth", { error: "The sign-in details are incorrect, or the account is inactive.", username });
  }
  const id = String(row.id);
  const legacyId = req.headers.cookie?.match(/(?:^|;\s*)learner=([a-f0-9-]{36})(?:;|$)/)?.[1];
  db.exec("BEGIN IMMEDIATE");
  try {
    if (legacyId && row.role === "learner") {
      const moved = db.prepare("INSERT INTO learner_profiles SELECT ?, profile FROM profiles WHERE id=? ON CONFLICT(account_id) DO NOTHING").run(id, legacyId);
      if (moved.changes) db.prepare("DELETE FROM profiles WHERE id=?").run(legacyId);
    }
    startSession(req, res, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (legacyId && row.role === "learner") res.clearCookie("learner");
  res.redirect(303, row.role === "admin" ? "/admin" : "/");
});

accounts.use((req, res, next) => {
  if (res.locals.user) return next();
  if (req.path.startsWith("/api/") || ["/profile/import", "/profile/suggestions"].includes(req.path)) {
    res.status(401).json({ error: "Sign in to your workspace to continue." });
  } else res.redirect(303, "/login");
});
accounts.post("/logout", (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sessionKey(req) ?? "");
  res.clearCookie("pathfolio_session", secretOptions).redirect(303, "/login");
});

accounts.use("/admin", (_req, res, next) => {
  if ((res.locals.user as Account).role === "admin") next();
  else res.status(403).send("Administrator access required.");
});
accounts.get("/admin", (_req, res) => {
  const users = db.prepare(`SELECT a.id,a.name,a.email,a.role,a.active,p.account_id IS NOT NULL AS has_profile
    FROM accounts a LEFT JOIN learner_profiles p ON p.account_id=a.id ORDER BY a.name COLLATE NOCASE`).all();
  const provider = getLlmProviderLabel();
  res.render("admin", { users, aiEnabled: isAiEnabled(), provider });
});
accounts.post("/admin/settings/ai", (req, res) => {
  const mode = req.body?.ai;
  if (mode !== "enable" && mode !== "disable") return res.sendStatus(400);
  setAiEnabled(mode === "enable");
  res.redirect(303, "/admin");
});
accounts.get("/admin/users/new", (_req, res) => {
  res.render("edit-user", { creating: true, member: { name: "", username: "" }, error: "" });
});
accounts.get("/admin/users/:id/edit", (req, res) => {
  const member = db.prepare("SELECT name,email AS username FROM accounts WHERE id=? AND role='learner'").get(req.params.id);
  if (!member) return res.sendStatus(404);
  res.render("edit-user", { creating: false, member, error: "" });
});

async function saveLearner(req: express.Request, res: express.Response) {
  const id = req.params.id;
  if (id && !db.prepare("SELECT 1 FROM accounts WHERE id=? AND role='learner'").get(String(id))) return res.sendStatus(404);
  const username = signInName(req.body);
  const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : username;
  const fail = (error: string, status = 422) => res.status(status).render("edit-user", {
    creating: !id, member: { name, username }, error,
  });
  if (!validUsername(username) || username === "admin" || name.length > 254) return fail("Choose a learner username without spaces. The username admin is reserved.");
  let changed;
  if (id) {
    changed = db.prepare("UPDATE OR IGNORE accounts SET name=?,email=? WHERE id=? AND role='learner'").run(name, username, String(id));
  } else {
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!validNewPassword(password)) return fail("Choose a password between 10 and 256 characters.");
    changed = db.prepare("INSERT INTO accounts(id,name,email,password_hash) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING")
      .run(randomUUID(), name, username, await hashPassword(password));
  }
  if (!changed.changes) return fail("This username is already in use.", 409);
  res.redirect(303, "/admin");
}
accounts.post("/admin/users/new", saveLearner);
accounts.post("/admin/users/:id/edit", saveLearner);
accounts.post("/admin/users/:id/access", (req, res) => {
  const active = req.body?.access;
  if (active !== "enable" && active !== "disable") return res.sendStatus(400);
  db.exec("BEGIN IMMEDIATE");
  try {
    const updated = db.prepare("UPDATE accounts SET active=? WHERE id=? AND role='learner'").run(Number(active === "enable"), req.params.id);
    if (updated.changes && active === "disable") db.prepare("DELETE FROM sessions WHERE account_id=?").run(req.params.id);
    db.exec("COMMIT");
    if (!updated.changes) return res.status(400).send("Select a learner account.");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.redirect(303, "/admin");
});
accounts.post("/admin/users/:id/delete", (req, res) => {
  const id = String(req.params.id);
  db.exec("BEGIN IMMEDIATE");
  try {
    const target = db.prepare("SELECT id FROM accounts WHERE id=? AND role='learner'").get(id);
    if (!target) {
      db.exec("ROLLBACK");
      return res.status(400).send("Select a learner account.");
    }
    db.prepare("DELETE FROM sessions WHERE account_id=?").run(id);
    db.prepare("DELETE FROM learning_paths WHERE account_id=?").run(id);
    db.prepare("DELETE FROM gap_analyses WHERE account_id=?").run(id);
    db.prepare("DELETE FROM learner_profiles WHERE account_id=?").run(id);
    db.prepare("DELETE FROM accounts WHERE id=? AND role='learner'").run(id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.redirect(303, "/admin");
});
