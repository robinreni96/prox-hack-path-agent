# agent.md — Pathfolio (`path-agent`) Setup & Development Guide

This guide helps humans and coding agents get **Pathfolio** running quickly after cloning the repository and work safely within its conventions.

## Overview

Pathfolio is a local web app for building personalized learning paths:
- **Skill profile**: manual entry or résumé import (PDF, DOCX, TXT up to 5 MB).
- **Gap analysis**: identifies missing skills for a learning goal using `skills.json` (plus optional AI).
- **Learning path & progress**: generates ordered steps with checklists, tracks completion, and reconciles progress when goals or gaps change.
- **AI features with fallback**: supports Gemini (priority) or OpenAI, and falls back deterministically when unconfigured, disabled, or unavailable.

## Prerequisites

- **Node.js `>= 24.0.0`** (required for native TypeScript execution, `node:sqlite`, `--env-file-if-exists`, and `node:test`).
- **npm** (comes with Node.js).

Verify your Node version:

```sh
node -v
```

## Quick Setup

### 1. Install dependencies

```sh
npm ci
```

### 2. Configure environment variables

Copy the example file:

```sh
cp .env.example .env
```

Edit `.env` as needed:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Local HTTP port (`127.0.0.1`) |
| `PROFILE_DB` | `data/profiles.sqlite` | SQLite database file path (auto-created) |
| `LLM_PROVIDER` | *(auto)* | Optional override: `openai-compatible`, `gemini`, `openai`, or `anthropic` |
| `LLM_BASE_URL` | *(empty)* | Standard OpenAI-compatible base URL (e.g. Ollama `http://localhost:11434/v1`, OpenRouter, Groq, vLLM) |
| `LLM_API_KEY` | *(empty)* | API key for `LLM_BASE_URL` (optional for local servers like Ollama) |
| `LLM_MODEL` | `gpt-4.1-mini` | Model ID for the configured standard LLM provider |
| `GEMINI_API_KEY` | *(empty)* | Optional Google AI Studio API key |
| `GEMINI_MODEL` | `gemini-flash-latest` | Gemini model ID |
| `OPENAI_API_KEY` | *(empty)* | Optional OpenAI API key |
| `OPENAI_MODEL` | `gpt-4.1-mini` | OpenAI model ID |
| `ANTHROPIC_API_KEY` | *(empty)* | Optional Anthropic API key |
| `ANTHROPIC_MODEL` | `claude-3-5-haiku-latest` | Anthropic model ID |

> **Security:** Never commit `.env`, API keys, tokens, or `data/`. Both `.env` and `/data/` are gitignored.

### 3. Create an initial admin account

Self-registration (`/register`) is disabled; accounts are created by an admin. On a fresh database, bootstrap an admin account using a 10–256 character password:

```sh
PATHFOLIO_ADMIN_PASSWORD='change-me-strong-password' npm run admin -- admin
```

- Running `npm run admin -- <existing-username>` promotes an existing active account to admin without changing its password.
- Do not store `PATHFOLIO_ADMIN_PASSWORD` in `.env` or shell history permanently.

### 4. Start the server

```sh
npm run dev
```

Open **http://127.0.0.1:3000** in your browser:
1. Sign in with your admin credentials (`admin` + the password you set).
2. Go to **Manage users → Create learner** to create a learner account.
3. Sign out and sign in as the learner to use the profile, gap analysis, and learning path workspace.

## Common Commands

| Command | Description |
|---|---|
| `npm run dev` | Run server in watch mode (`--watch`) |
| `npm start` | Run server without watch mode |
| `npm run check` | Type-check with TypeScript (`tsc --noEmit`) |
| `npm test` | Run all test suites (`node --test test/*.test.ts`) |
| `npm run admin -- <username>` | Create or promote an admin account |

## Project Structure

```text
src/
  server.ts       # Express 5 app, page routes, and JSON API (/api/profile, /api/gaps, /api/path)
  accounts.ts     # Cookie session auth, CSRF origin check, /admin user & AI toggle routes
  credentials.ts  # Password hashing & username/password validation
  store.ts        # node:sqlite schema, skills.json catalog, persistence helpers
  resume.ts       # In-memory PDF (pdf-parse), DOCX (mammoth), and TXT résumé parser
  goals.ts        # AI + fallback learning goal suggestions
  gaps.ts         # Skill graph + AI gap analysis
  path.ts         # Learning path generation, checklist progress, and change reconciliation
  llm.ts          # Unified LLM connector (OpenAI-compatible, Gemini, OpenAI, Anthropic)
  gemini.ts       # Gemini JSON-schema API client
  make-admin.ts   # CLI script for bootstrapping/promoting admins
views/            # EJS server-rendered templates
public/           # Static assets served at /assets
test/             # Integration & unit tests (gaps, goals, llm, path, workspace)
skills.json       # Skill taxonomy graph
data/             # Local SQLite DB (gitignored, created automatically)
```

## AI Behavior & Testing Fallbacks

- Auto-detection priority: `LLM_BASE_URL` (OpenAI-compatible) → `GEMINI_API_KEY` → `OPENAI_API_KEY` → `ANTHROPIC_API_KEY`. Set `LLM_PROVIDER` to override.
- Any OpenAI-compatible server (Ollama, LM Studio, OpenRouter, Groq, vLLM, etc.) works by setting `LLM_BASE_URL` and `LLM_MODEL` (plus `LLM_API_KEY` if required).
- If no provider is configured (or if an LLM request fails), the app automatically falls back to deterministic graph/starter outputs.
- Admins can toggle AI on/off at runtime from `/admin` (`app_settings.ai_enabled` in SQLite) to test fallback paths without removing API keys.

## Conventions for Coding Agents

- **No build step:** Node 24 runs `.ts` files directly (`"type": "module"`, `allowImportingTsExtensions: true`). Keep `.ts` extensions on relative imports.
- **Database:** Uses Node's built-in `node:sqlite` (`DatabaseSync`). Schema initializes automatically on startup in `src/store.ts`.
- **Verification:** Always run `npm run check && npm test` after making code changes.
- **Git hygiene:** Do not commit `.env`, `data/`, or secrets.
