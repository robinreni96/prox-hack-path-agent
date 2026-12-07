import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import catalog from "../skills.json" with { type: "json" };

export const skills = catalog.toSorted((a, b) => a.name.localeCompare(b.name));
export const levels = ["Beginner", "Intermediate", "Advanced"] as const;
export type SkillRating = { id: number; level: string };
export interface Profile {
  skills: SkillRating[];
  experience: string;
  goal: string;
}
export interface GapSkill {
  id: number | null;
  name: string;
  parentName: string | null;
  reason: string;
  origin: "graph" | "ai" | "custom";
}
export interface GapAnalysis {
  goal: string;
  source: "ai" | "graph";
  missing: GapSkill[];
  covered: { id: number; name: string; level: string }[];
}
export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}
export interface PathStep {
  id: string;
  skill: string;
  parentSkill: string | null;
  title: string;
  objective: string;
  practice: string;
  learnItems?: ChecklistItem[];
  practiceItems?: ChecklistItem[];
  estimatedHours: number;
  status: "todo" | "done";
  completedAt?: string | null;
  evidence?: string;
}
export interface PathChangeSummary {
  reason: string;
  carriedOver: string[];
  added: string[];
  removed: string[];
  removedCompleted: string[];
}
export interface LearningPath {
  goal: string;
  gapSignature: string;
  source: "ai" | "graph";
  summary: string;
  steps: PathStep[];
  lastChange?: PathChangeSummary | null;
}
export interface Account {
  id: string;
  name: string;
  email: string;
  role: "admin" | "learner";
}

const dbFile = resolve(process.env.PROFILE_DB ?? "data/profiles.sqlite");
mkdirSync(dirname(dbFile), { recursive: true });
export const db = new DatabaseSync(dbFile);
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, profile TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'learner',
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS learner_profiles (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id), profile TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gap_analyses (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id), analysis TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS learning_paths (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id), path TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  );
`);

export function isAiEnabled(): boolean {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'ai_enabled'").get();
  return row ? String(row.value) !== "0" : true;
}

export function setAiEnabled(enabled: boolean) {
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('ai_enabled', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(enabled ? "1" : "0");
}

export function loadProfile(accountId: string): Profile | undefined {
  const row = db.prepare("SELECT profile FROM learner_profiles WHERE account_id = ?").get(accountId);
  if (row) return JSON.parse(String(row.profile)) as Profile;
}

export function loadGapAnalysis(accountId: string): GapAnalysis | undefined {
  const row = db.prepare("SELECT analysis FROM gap_analyses WHERE account_id = ?").get(accountId);
  if (row) return JSON.parse(String(row.analysis)) as GapAnalysis;
}

export function saveGapAnalysis(accountId: string, analysis: GapAnalysis) {
  db.prepare(`INSERT INTO gap_analyses (account_id, analysis) VALUES (?, ?)
    ON CONFLICT(account_id) DO UPDATE SET analysis = excluded.analysis`).run(accountId, JSON.stringify(analysis));
}

export function deleteGapAnalysis(accountId: string) {
  db.prepare("DELETE FROM gap_analyses WHERE account_id = ?").run(accountId);
}

export function loadLearningPath(accountId: string): LearningPath | undefined {
  const row = db.prepare("SELECT path FROM learning_paths WHERE account_id = ?").get(accountId);
  if (row) return JSON.parse(String(row.path)) as LearningPath;
}

export function saveLearningPath(accountId: string, path: LearningPath) {
  db.prepare(`INSERT INTO learning_paths (account_id, path) VALUES (?, ?)
    ON CONFLICT(account_id) DO UPDATE SET path = excluded.path`).run(accountId, JSON.stringify(path));
}

export function deleteLearningPath(accountId: string) {
  db.prepare("DELETE FROM learning_paths WHERE account_id = ?").run(accountId);
}

export function namedSkills(ratings: SkillRating[]) {
  return ratings.map(({ id, level }) => ({ id, name: skills.find(skill => skill.id === id)?.name ?? "Unknown skill", level }));
}
