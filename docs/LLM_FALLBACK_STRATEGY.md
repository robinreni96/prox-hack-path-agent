# LLM & Fallback Strategy

Pathfolio uses LLM/GenAI capabilities (Google Gemini via `src/gemini.ts`, with OpenAI fallback in goals, gap analysis, and learning paths) to personalize the learner experience while guaranteeing every core workflow remains fully functional when AI is disabled, unconfigured, slow, or returns invalid output.

## Global AI Control

Administrators can toggle AI/LLM features globally from **`/admin`** (`POST /admin/settings/ai`).

- Stored in SQLite (`app_settings.ai_enabled` via `isAiEnabled()` / `setAiEnabled()` in `src/store.ts`).
- When disabled, **all four LLM features** immediately bypass external provider calls for every user and run in deterministic local / skill-graph mode.
- Every LLM call also enforces request timeouts (`AbortSignal.timeout`), strict JSON schema validation, and `try / catch` error recovery so provider failures never break the user flow.

---

## Feature-by-Feature Fallback Matrix

| Feature | Implementation | AI Mode | Fallback Mode | UI Indicator |
|---|---|---|---|---|
| **1. Résumé experience summary** | `src/resume.ts` (`parseResume`) | Gemini summarizes extracted résumé text into up to 8 numbered, past-tense accomplishments (`source: "gemini"`). | Local section parser extracts and cleans **Work** and **Projects** excerpts within 1,200 chars (`source: "local"`). | `"Added a Gemini work and project summary."` vs `"AI summary unavailable. Added a local résumé excerpt."` |
| **2. Learning goal suggestions** | `src/goals.ts` (`suggestGoals`) | Gemini / OpenAI generates 3 specific, first-person learning goals with observable deliverables (`source: "ai"`). | Deterministic starter goals anchored to the learner's first saved skill (`source: "examples"`). | `"AI suggestions"` vs `"AI unavailable. Here are some starter goals."` |
| **3. Skill gap analysis** | `src/gaps.ts` (`analyzeGaps`, `graphGapAnalysis`) | Gemini / OpenAI reviews the learner's profile + `skills.json` graph and returns ordered missing skills with tailored reasons (`source: "ai"`). | Deterministic skill-graph traversal on `skills.json` (`source: "graph"`). | `"AI + Skill Graph"` vs `"Skill Graph"` badge |
| **4. Learning path generation** | `src/path.ts` (`generateLearningPath`, `buildGraphPath`) | Gemini / OpenAI generates goal-tailored, atomic **Things to learn** and **Hands-on practice** checklists bridging from the learner's stack (`source: "ai"`). | Deterministic prerequisite-ordered roadmap populated from the curated `skill-topics.json` knowledge base (`source: "graph"`). | `"AI + Skill Graph"` vs `"Skill Graph"` badge |

---

## Detailed Fallback Mechanics

### 1. Résumé Experience Summary (`src/resume.ts`)
- **Trigger for fallback:** Admin AI toggle is off, `GEMINI_API_KEY` is unset, network/HTTP error, timeout (25s), or invalid JSON output.
- **How fallback works:**
  1. Extracts plain text from PDF (`pdf-parse`), DOCX (`mammoth`), or UTF-8 TXT.
  2. Splits lines by recognized headings (`Work experience`, `Projects`, `Summary`, `Goals`, etc.) and strips emails/URLs.
  3. Matches catalog skills deterministically against `skills.json` + aliases (always local).
  4. Formats a clean `Work — ...` and `Projects — ...` excerpt within the 1,200-character budget.

### 2. Learning Goal Suggestions (`src/goals.ts`)
- **Trigger for fallback:** Admin AI toggle is off, no provider key set, provider error/timeout, or response does not contain exactly 3 non-empty strings under 300 characters.
- **How fallback works:**
  - Builds 3 actionable first-person starter goals anchored to the learner's first listed skill (or a REST API / TypeScript default if no skills are listed yet).

### 3. Skill Gap Analysis (`src/gaps.ts`)
- **Trigger for fallback:** Admin AI toggle is off, no provider key set, provider error/timeout, or empty/invalid JSON response.
- **How fallback works (`graphGapAnalysis`):**
  1. **Goal skill matching:** Scans `profile.goal` against all 100 skills in `skills.json` plus aliases (e.g., `React` → `React.js`, `Postgres` → `PostgreSQL`, `K8s` → `Kubernetes`, `Go` → `Golang`), ordered by appearance in the goal.
  2. **Prerequisite traversal:** Walks `parent_id` up the skill graph for each matched skill (e.g., `Next.js` → `JavaScript` → `Node.js` → `Next.js`).
  3. **Broad category expansion:** If a matched parent skill has no specific child mentioned or owned (e.g., `DevOps`), adds up to 3 unowned direct children from `skills.json`.
  4. **Profile diff:** Separates skills already in `profile.skills` (`covered`) from missing skills (`missing`, capped at 8). Learners can always manually add or remove skills on `/profile/gaps`.

### 4. Learning Path Generation (`src/path.ts` + `skill-topics.json`)
- **Trigger for fallback:** Admin AI toggle is off, no provider key set, provider error/timeout, or invalid/empty step list.
- **How fallback works (`buildGraphPath`):**
  1. **Skill-graph filtering:** Considers only applicable missing skills present in the skill graph (`skills.json` / `skill-topics.json`).
  2. **Topological ordering:** Sorts missing skills by `parent_id` depth so foundational prerequisites always appear before dependent skills.
  3. **Curated knowledge base (`skill-topics.json`):** Populates each step's **Things to learn** (6–8 atomic topics) and **Hands-on practice** (4 concrete tasks) checklists from `skill-topics.json`, which covers all 100 skills in `skills.json`.
  4. **Progress & reconciliation parity:** Interactive checklists, gated step completion, **Up next** tracking, and **Path updated** progress preservation work identically in both AI and fallback modes.
