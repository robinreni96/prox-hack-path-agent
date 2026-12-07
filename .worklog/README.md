# Work log

Record the decisions that shaped your solution, and why you made them. Pick real choices you had to weigh, not every small step. Judges and reviewers read this alongside your code, demo and agent files.

Keep it short: a few lines per field is enough. Don't put your name or other personal details in this file.

## Linking decisions to your git history

Every decision must be traceable in your commits. Follow these three rules:

1. **Give each decision an ID**: `D1`, `D2`, `D3`, and so on, in the order you make them.
2. **Log it when you make it.** Add the entry to this file in the same commit as the first code that carries the decision out, or in an earlier commit. Don't write the log at the end.
3. **Tag every commit that carries the decision out** with a trailer on the last line of the commit message:

   ```
   Add retry wrapper for outbound HTTP calls

   Decision: D4
   ```

   A commit that carries out more than one decision gets one trailer line per decision.

Don't squash, rebase or force-push your history, because that removes the link between this log and your code.

Check your links before you submit:

```
git log --grep="Decision: D4" --oneline
git log --oneline -- .worklog/README.md
```

The first command should list the commits for that decision. The second should show this file growing over the five days, not appearing in one commit at the end.

## About your build

| | |
|---|---|
| Stack you built in | TypeScript (Node.js), Express, SQLite |
| Interface (API, CLI, UI, other) | Web UI + JSON API (`/api/profile`, `/api/gaps`, `/api/path`) |
| Coding agent(s) and model(s) | Codex (GPT-6), OpenCode (Gemini) |
| LLM used in the agent feature | Unified connector: OpenAI-compatible APIs (Ollama, OpenRouter, Groq, etc.), Google Gemini, OpenAI Responses, or Anthropic |
| Extensions built, if any | Résumé import (AI + skill-filtered local fallback), account administration, runtime AI toggle & status badge, standard LLM connector |

## Decisions

### D1. Build the learner profile in TypeScript

- **When:** Day 4, 7 December
- **Area:** Stack and persistence
- **Context:** The first working feature needs to save a learner's skills, levels, experience, and goal.
- **Options considered:** The assigned Close stacks were TypeScript (Node.js) and PHP.
- **Choice:** TypeScript with Express, a server-rendered form, and local SQLite storage.
- **Why:** The profile can use the starter graph's numeric IDs directly. SQLite keeps setup to one application process. Returning learners need the same browser cookie to access their profile.
- **Agent's role:** Codex proposed the stack and built the requested profile form. The developer chose to implement step 2 before starting gap analysis.
- **Commits:** Pending first implementation commit.
- **Looking back:** Revisit after the demo.

### D2. Import a résumé into an editable draft

- **When:** Day 4, 7 December
- **Area:** Profile onboarding
- **Context:** The developer found that entering skills and experience repeated information already in a résumé.
- **Options considered:** Send the résumé to a language model or extract text locally and match the starter skill catalog.
- **Choice:** Extract text locally, preserve existing entries, and let the learner review the draft before saving.
- **Why:** The import works without a model key and keeps uploaded files in memory. It relies on recognizable skill names and section headings.
- **Agent's role:** The developer requested résumé import as an alternative to manual entry. Codex implemented file parsing and draft merging.
- **Commits:** Pending implementation commit.
- **Looking back:** Revisit heading and skill coverage after learner feedback.

### D3. Give each learner a persistent account workspace

- **When:** Day 4, 7 December
- **Area:** Identity and profile context
- **Context:** Learners need a reusable profile and admins need to manage access.
- **Options considered:** Keep browser-only identities or bind profiles to accounts with server-side sessions.
- **Choice:** Use accounts, hashed passwords and revocable sessions. Grant admin access locally. Reset clears one learner's profile after confirmation.
- **Why:** The same learner can return from another browser. Future features read the reviewed account profile. Existing anonymous profiles can move across at registration.
- **Agent's role:** The developer requested accounts, admin management and reset. Codex implemented the flows and checked account isolation.
- **Commits:** Pending implementation commit.
- **Looking back:** Revisit after the demo.

### D4. Let learners own their levels and goal

- **When:** Day 4, 7 December
- **Area:** Onboarding and AI
- **Context:** The learner wants guidance grounded in their work and project experience.
- **Options considered:** Infer levels and goals from résumé text or ask the learner to rate skills and choose a goal.
- **Choice:** Prefill skills and a local extractive summary. Offer optional model-generated goals with labeled fallback examples.
- **Why:** The learner reviews the evidence and determines proficiency. Provider downtime still allows completion.
- **Agent's role:** The developer specified the onboarding order. Codex implemented the suggestions, validation and failure path.
- **Commits:** Pending implementation commit.
- **Looking back:** Revisit after the demo.

### D5. Let administrators provision learner accounts

- **When:** Day 4, 7 December
- **Area:** Account access
- **Context:** The developer requested that admins assign each learner a username and password.
- **Options considered:** Public registration or account creation from the admin dashboard.
- **Choice:** Restrict learner creation to admins and keep existing email logins working. A local command can bootstrap the first administrator.
- **Why:** The admin controls workspace access and existing learners keep their profiles.
- **Agent's role:** Codex updated the sign-in and admin flows and tested both authorized creation and denied attempts.
- **Commits:** Pending implementation commit.
- **Looking back:** Revisit after the demo.

### D6. Graph-first gap analysis, learning path, and progress reconciliation

- **When:** Day 5, 8 December
- **Area:** Gap analysis, learning path, and progress tracking
- **Context:** Learners need missing skills ordered by prerequisites, actionable checklists, and continuity when goals or gaps change.
- **Options considered:** Regenerate paths from scratch on every edit or reconcile new paths against completed steps.
- **Choice:** Start from `skills.json` prerequisite traversal, allow adding/removing custom skills, require checklist completion before marking a step done, and carry over completed steps when the path changes.
- **Why:** Deterministic graph baselines guarantee reliable ordering even offline, while reconciliation avoids losing learner progress.
- **Agent's role:** Implemented gap traversal, checklist gating, path reconciliation, and unit/integration tests.
- **Commits:** Pending commit (`Decision: D6`).

### D7. Replace provider-specific calls with a unified LLM connector

- **When:** Day 5, 8 December
- **Area:** Agent / LLM integration and observability
- **Context:** Features duplicated OpenAI calls and résumé summarization only worked with Gemini, limiting local/standard LLM setups.
- **Options considered:** Keep separate per-provider helpers or introduce one standard connector (`src/llm.ts`) with a runtime AI toggle.
- **Choice:** Built `llmJson` supporting OpenAI-compatible Chat Completions (`LLM_BASE_URL`), Gemini, OpenAI Responses, and Anthropic, plus an admin AI toggle and top-bar green/red AI status indicator.
- **Why:** Anyone cloning the repo can plug in any standard local or hosted LLM (or test deterministic fallbacks live) without code changes.
- **Agent's role:** Built `src/llm.ts`, refactored all AI call sites, added the workspace AI status badge, and wrote connector tests.
- **Commits:** Pending commit (`Decision: D7`).

### D8. Extract full résumé experience in both AI and fallback modes

- **When:** Day 5, 8 December
- **Area:** Résumé import UX
- **Context:** The 8-item AI cap and 1,200-char local excerpt dropped earlier roles and projects on longer résumés.
- **Options considered:** Keep short excerpts or extract full skill-relevant experience lists with clear review prompts.
- **Choice:** Raised the experience budget to 4,000 chars, removed the 8-item AI limit, filtered local fallback items by matched skill names into numbered lists, and moved import status into a highlighted review banner above the skills form.
- **Why:** Preserves complete technical context for gap analysis and prompts learners to review/edit extracted data when AI is off.
- **Agent's role:** Updated `src/resume.ts`, validation limits, highlighted info banner, and fallback tests.
- **Commits:** Pending commit (`Decision: D8`).

## Anything else

- Setup guide added in `agent.md` for quick onboarding after cloning (`npm ci`, `.env`, `npm run admin`, `npm run dev`).
- Known limitation: résumé PDF parsing relies on text-based PDFs (scanned image PDFs are not OCR'd).
