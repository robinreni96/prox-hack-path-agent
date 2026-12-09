# Pathfolio — Learning Path Agent

Pathfolio is a web application for building personalized learning paths in unfamiliar tech stacks. It combines a structured skill graph (`skills.json`) and curated skill knowledge base (`skill-topics.json`) with optional LLM/AI enhancements and full deterministic fallbacks.

Demo Video: https://www.loom.com/share/f10466d423e34f8498104d0661f2f669

## Tech Stack

- **Runtime:** Node.js 24+ (native TypeScript execution & `node:sqlite`)
- **Backend:** TypeScript, Express 5, SQLite
- **Frontend:** EJS templates, vanilla JavaScript, CSS
- **Document parsing:** `pdf-parse`, `mammoth` (PDF, DOCX, and TXT résumé import)
- **LLM providers (optional):** Google Gemini, OpenAI, Anthropic, or any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter, Groq, etc.)

## Core Capabilities

1. **Skill Profile** — Import a résumé (PDF/DOCX/TXT) or enter skills, proficiency levels, work/project experience, and a learning goal; view the Skill Profile Dashboard.
2. **Gap Analysis** — Identify missing prerequisite and target skills starting from `skills.json`, with the ability to add catalog or custom skills and remove items.
3. **Learning Path** — Generate an ordered, prerequisite-first roadmap with collapsible skill dropdowns containing atomic **Things to learn** and **Hands-on practice** checklists.
4. **Progress Check** — Track individual checklist items, unlock step completion once every item in a skill is checked, highlight **Up next**, and preserve completed progress with a **Path updated** summary whenever the gap list or goal changes.
5. **AI / LLM Features & Fallback** — Optional LLM enhancement for résumé summaries, goal suggestions, gap analysis, and learning paths, plus an **Admin AI toggle** (`/admin`) to enable/disable AI globally and fall back cleanly to local / skill-graph mode. See [`LLM_FALLBACK_STRATEGY.md`](LLM_FALLBACK_STRATEGY.md) for details.

---

## Quick Start with Docker

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) and Docker Compose

### 1. Clone and configure
```sh
git clone <your-repo-url>
cd prox-hack-path-agent
cp .env.example .env
```
Edit `.env` if you want to add an LLM API key (optional—the app works without one using skill-graph fallback).

### 2. Start the container
```sh
docker compose up --build -d
```

### 3. Create the initial administrator account
Run once to create the `admin` user (choose a password of at least 10 characters):
```sh
docker compose exec -e PATHFOLIO_ADMIN_PASSWORD="your-secure-password" pathfolio npm run admin -- admin
```

### 4. Open the app
Visit [http://127.0.0.1:3000](http://127.0.0.1:3000), sign in as `admin`, and create learner accounts from **Manage users → Create learner**.

SQLite data is persisted in the `pathfolio_data` Docker volume. To stop the container:
```sh
docker compose down
```

### Plain `docker build` / `docker run` (without Compose)
```sh
docker build -t pathfolio .
docker run -d --name pathfolio -p 3000:3000 -v pathfolio_data:/app/data --env-file .env pathfolio
docker exec -e PATHFOLIO_ADMIN_PASSWORD="your-secure-password" pathfolio npm run admin -- admin
```

---

## Local Development Setup

### Prerequisites
- **Node.js 24+** (`node -v`)

### 1. Clone and install dependencies
```sh
git clone <your-repo-url>
cd prox-hack-path-agent
npm ci
```

### 2. Configure environment
```sh
cp .env.example .env
```
Update `.env` with any optional LLM credentials (never commit `.env`).

### 3. Create an administrator account
Set a temporary password of at least 10 characters and run:
```sh
PATHFOLIO_ADMIN_PASSWORD="your-secure-password" npm run admin -- admin
```
Running the same command for an existing active username promotes that account to admin while preserving its password.

### 4. Start the development server
```sh
npm run dev
```
Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in.

### Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start server with `--watch` auto-reload and `.env` loading |
| `npm start` | Start server normally with `.env` loading |
| `npm run check` | Run TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run unit and integration test suites (`node --test`) |
| `npm run admin -- <username>` | Create or promote an administrator account |

---

## LLM / AI Provider Configuration

Pathfolio runs without any API key (using local/skill-graph fallbacks). To enable AI features, set one of the following in `.env` and restart the app:

- **Google Gemini:** `GEMINI_API_KEY` (and optional `GEMINI_MODEL`, default `gemini-flash-latest`)
- **OpenAI:** `OPENAI_API_KEY` (and optional `OPENAI_MODEL`, default `gpt-4.1-mini`)
- **Anthropic:** `ANTHROPIC_API_KEY` (and optional `ANTHROPIC_MODEL`, default `claude-3-5-haiku-latest`)
- **Any OpenAI-compatible provider** (Ollama, LM Studio, OpenRouter, Groq, etc.):
  ```env
  LLM_PROVIDER=openai-compatible
  LLM_BASE_URL=http://localhost:11434/v1
  LLM_MODEL=llama3.2
  LLM_API_KEY=ollama
  ```

Administrators can toggle AI/LLM features on or off for all users at any time from **`/admin`**.

---

## Project Structure

```text
├── src/
│   ├── server.ts        # Express app and web/API routes
│   ├── accounts.ts      # Session auth, login/logout, and admin user/AI management
│   ├── store.ts         # SQLite persistence (accounts, profiles, gaps, paths, settings)
│   ├── resume.ts        # PDF/DOCX/TXT extraction, skill matching, and summary generation
│   ├── goals.ts         # Learning goal suggestions (AI + starter fallback)
│   ├── gaps.ts          # Skill-graph traversal and AI-enhanced gap analysis
│   ├── path.ts          # Learning path generation, checklist progress, and reconciliation
│   ├── llm.ts           # Unified LLM provider connector (OpenAI-compatible, Gemini, OpenAI, Anthropic)
│   ├── gemini.ts        # Gemini JSON-schema client
│   ├── credentials.ts   # Password hashing and username validation
│   └── make-admin.ts    # CLI script to bootstrap/promote an admin account
├── views/               # EJS templates (dashboard, profile, goal, gaps, path, admin, auth)
├── public/              # Static CSS and client-side JS
├── test/                # Node test runner unit and integration tests
├── .worklog/
│   ├── README.md        # Architecture & engineering decision log
│   └── sessions/        # Sanitized OpenCode session logs
├── agent.md             # Setup & development guide for contributors and coding agents
├── skills.json          # 100-skill taxonomy graph (id, name, parent_id)
├── skill-topics.json    # Curated learn & practice checklists for all 100 skills
├── Dockerfile           # Production container image (Node 24 slim, non-root)
├── docker-compose.yml   # Local one-command Docker Compose setup
└── LLM_FALLBACK_STRATEGY.md
```

## API Endpoints (Session Authenticated)

- `GET /api/profile` — Returns the signed-in learner's skills (with names/levels), experience, and goal (`404` if incomplete).
- `GET /api/gaps` — Returns the learner's saved/computed skill gap analysis (`missing` and `covered` skills).
- `GET /api/path` — Returns the learner's learning path steps, checklist state, change summary, and computed `progress`.

---

## Agent Files, Work Log & Session Logs

- **Agent setup guide:** [`agent.md`](agent.md)
- **Decision log:** [`.worklog/README.md`](.worklog/README.md)
- **Session logs (sanitized):** Available in [`.worklog/sessions/`](.worklog/sessions/) (`session-1-llm-workflow.json` and `session-2-agent-setup-and-llm-connector.json`), with local paths, emails, usernames, IDs, and secrets scrubbed.
