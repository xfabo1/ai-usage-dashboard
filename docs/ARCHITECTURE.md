# AI Usage Dashboard: Architecture

Status: draft v0.1 (2026-11-27). UI design is out of scope for this document.

## 1. Requirements

| # | Requirement | Notes |
|---|-------------|-------|
| R1 | One terminal command starts the app and opens a localhost website | `ai-usage` → server on `127.0.0.1` → browser opens |
| R2 | Show AI usage per day / week / month / custom range | tokens (input / output / cached), requests, cost |
| R3 | Covers the major LLM providers the user has connected | per provider, per model, per connection |
| R4 | The user can connect and disconnect providers from the UI | API key or local-log source |
| R5 | Connections and history persist after the app is closed | SQLite plus the OS keychain |
| R6 | Open source, easy to install on Windows, macOS and Linux | `npx ai-usage-dashboard` or `npm i -g` |

## 2. Where usage data comes from

The app can only show what a provider exposes, so this section shapes everything else.
"Connecting an AI" therefore means one of three kinds of **source**:

### A. Provider usage/billing APIs (remote, authoritative)

| Provider | Endpoint | Credential | Granularity | Notes |
|----------|----------|------------|-------------|-------|
| OpenAI API | Usage API `/v1/organization/usage/completions` (plus embeddings, images, audio…) and Costs API `/v1/organization/costs` | **Admin key** (not a normal project key) | 1m / 1h / 1d buckets, `group_by=model` | Cost comes from the provider |
| Anthropic API | Admin API `/v1/organizations/usage_report/messages` and `/v1/organizations/cost_report` | **Admin key** `sk-ant-admin…` | 1m / 1h / 1d buckets, group by model | Admin API needs an organization account, not an individual one |
| OpenRouter | `/api/v1/key` (credits and usage), `/api/v1/activity` (per-day, per-model) | API key (activity may need a provisioning key) | daily | Covers many models through one account. Verify the endpoints |
| Google Gemini API | No direct usage API. Options are Cloud Monitoring metrics or Cloud Billing export to BigQuery | GCP service account | hourly or daily | Hard; phase 3 |
| xAI, Mistral, DeepSeek, Groq… | Mostly balance endpoints or nothing | API key | — | Check each one. If none exists, use source C |

### B. Local logs of AI tools (no keys needed, very valuable)

| Tool | Location | What is in it |
|------|----------|---------------|
| Claude Code | `~/.claude/projects/**/*.jsonl` | Each assistant message has `model` and `usage` (input, output, cache read, cache creation) and a message id |
| Codex CLI | `~/.codex/sessions/**/*.jsonl` | `token_count` events per turn |
| Gemini CLI, others | `~/.gemini/…` and similar | Verify each tool; added as plugins |

Cost for these sources is **estimated** from token counts and a price table (see §6.4).
Important: Claude Code deletes logs older than `cleanupPeriodDays` (default 30). Our database
keeps everything already imported, so the dashboard ends up storing history the tool itself has discarded.

### C. Later: local proxy mode (phase 3+)

An OpenAI- and Anthropic-compatible proxy on localhost that records the `usage` of each response.
It works with any provider, but only for traffic the user routes through it.

### Explicitly out of scope

Consumer chat subscriptions (ChatGPT Plus, the claude.ai web app, the Gemini app) have no public usage API.
Scraping them is fragile and probably breaks their terms of service. We say so in the README.

## 3. Tech stack decision

**Decision: TypeScript end to end: Node.js backend and CLI, React + Vite frontend, one npm package.**

| Concern | Node + TS (chosen) | C# / .NET |
|---------|--------------------|-----------|
| "Type a command" install | `npx ai-usage-dashboard` works with zero install wherever Node is present; `npm i -g` | `dotnet tool install -g` needs the .NET SDK. Self-contained binaries are about 60–80 MB for each OS |
| Frontend | React is the target anyway, so one language and shared types | Needs a split stack (C# API + a JS frontend) |
| Database | Built-in `node:sqlite` (Node ≥ 22.13), no native compile | EF Core / Microsoft.Data.Sqlite, also fine |
| Ecosystem for this niche | ccusage and similar tools are JS, and JSONL/HTTP work is easy | Fine, but fewer reference projects |
| Contributors (open source) | Largest pool | Smaller |

C# would work, but it would add a second language and a heavier distribution with no gain for users.

### Libraries

| Layer | Choice | Why |
|-------|--------|-----|
| HTTP server | **Hono** + `@hono/node-server` | Small, TypeScript first, has a typed RPC client for the frontend |
| Database | **`node:sqlite`** (built in) | No native dependencies, so installs don't fail on Windows |
| Secrets | **`@napi-rs/keyring`** (OS keychain: Windows Credential Manager, macOS Keychain, libsecret) | Prebuilt binaries, no node-gyp |
| CLI args | `node:util` `parseArgs` | Built in |
| Open browser | `open` | Works on all three operating systems |
| Frontend | React 19, Vite, TanStack Query; a charting library chosen in the UI phase | — |
| Build | `tsup` for the CLI and server, `vite build` for the web app; static output copied to `apps/cli/dist/web` | One publishable package |

## 4. High-level architecture

```
 terminal: `ai-usage`
        │
        ▼
┌──────────────────────────── Node process (apps/cli) ────────────────────────────┐
│  CLI (parseArgs) ── single-instance check (lockfile) ── opens browser with token  │
│        │                                                                          │
│        ▼                                                                          │
│  HTTP server (Hono, 127.0.0.1 only)                                               │
│   ├─ GET  /               → static React build                                    │
│   ├─ /api/connections     → CRUD connections (secrets never returned)             │
│   ├─ /api/usage           → aggregated query (range, granularity, group by, tz)   │
│   ├─ /api/sync            → trigger sync, sync status                             │
│   └─ /api/providers       → list of available connector types and their forms     │
│        │                                                                          │
│  Sync engine ── runs at startup + every N min while open + on demand              │
│        │  for each enabled connection: connector.sync(cursor) → records           │
│        ▼                                                                          │
│  Connectors (plugin interface)                                                    │
│   openai-admin │ anthropic-admin │ openrouter │ claude-code-logs │ codex-logs │ … │
│        │                                                                          │
│  Pricing service (bundled price table + optional refresh) → estimates cost        │
│        │                                                                          │
│  Storage: SQLite (data dir)           Secrets: OS keychain (fallback: 0600 file)  │
└──────────────────────────────────────────────────────────────────────────────────┘
```

## 5. Components

### 5.1 CLI (`ai-usage`)
- `ai-usage`: start the server (default port 4319, or the next free one) and open the browser.
- Flags: `--port`, `--no-open`, `--host` (refuses anything other than loopback unless `--unsafe-expose`), `--data-dir`.
- Subcommands, later: `ai-usage sync` (headless sync, can be used from cron or Task Scheduler), `ai-usage doctor`, `ai-usage reset`.
- **Single instance**: write `{pid, port, token}` to `<dataDir>/server.lock`. If that process is alive, open the browser at the existing instance and exit.
- Ctrl+C shuts down cleanly (closes the database and finishes the in-flight sync).

### 5.2 Local HTTP server
- Binds to `127.0.0.1` only.
- **Protecting localhost**: any website the user visits can send requests to localhost.
  - Generate a random token on every launch. The browser opens `http://127.0.0.1:PORT/?t=TOKEN`, the server swaps it for an `HttpOnly; SameSite=Strict` cookie, and all `/api/*` routes require that cookie.
  - Check the `Host` header (`127.0.0.1:PORT` / `localhost:PORT`) to block DNS-rebinding attacks.
  - No CORS headers.
- Secrets are write-only through the API. Responses show only a masked hint (`sk-…a1b2`).

### 5.3 Connectors (the extension point)
```ts
interface Connector {
  id: string;                         // "openai-admin"
  displayName: string;
  kind: "api" | "local-logs";
  fields: ConfigField[];              // drives the "connect" form in the UI
  secretFields: string[];             // stored in the keychain, never in the DB
  validate(ctx): Promise<ValidationResult>;   // "test connection" button
  sync(ctx, cursor): AsyncIterable<UsageRecord[]>; // incremental, resumable
}
```
- Each connector lives in its own folder, so contributors can add providers without touching the core.
- Local-log connectors auto-detect: if `~/.claude/projects` exists, the UI offers "Claude Code detected, enable?".

### 5.4 Sync engine
- The app isn't running all the time, so **every connector must backfill**:
  - API connectors: store a cursor (last complete bucket). On each sync, fetch from `cursor − 48h` to now. Re-fetching the recent window fixes late-arriving data, and upserts keep it idempotent. On first connect, backfill N days (default 90; this is configurable and limited by what the provider keeps).
  - Log connectors: keep a per-file state `(path, size, mtime, byteOffset)`, read only appended bytes, and deduplicate by message id. Files that have been deleted keep their already-imported rows.
- Runs at startup without blocking the UI. The UI shows "syncing…" and stale-data badges. After that it runs every 15 minutes while the app is open, plus a manual "Sync now".
- Per-connection error status (`last_error`, `last_success_at`), with exponential backoff on 429/5xx.
- Optional later: `ai-usage sync --install-schedule` registers an OS scheduled task, for people who want history even if they never open the dashboard.

## 6. Data model & persistence

### 6.1 Locations
| OS | Data dir |
|----|----------|
| Windows | `%APPDATA%\ai-usage-dashboard` |
| macOS | `~/Library/Application Support/ai-usage-dashboard` |
| Linux | `$XDG_DATA_HOME/ai-usage-dashboard` (default `~/.local/share/…`) |

Contents: `usage.db` (SQLite, WAL mode), `server.lock`, `logs/`.

### 6.2 Schema (v1)
```sql
connections(
  id TEXT PK, connector_id TEXT, label TEXT,
  config_json TEXT,              -- non-secret settings only
  enabled INTEGER, created_at INTEGER,
  last_sync_at INTEGER, last_success_at INTEGER, last_error TEXT
)
sync_state(connection_id TEXT PK, cursor_json TEXT, updated_at INTEGER)

usage_records(
  id INTEGER PK,
  connection_id TEXT, provider TEXT, model TEXT,
  ts_start INTEGER,              -- UTC epoch ms
  bucket_ms INTEGER,             -- 0 = single event, 3600000 = hourly bucket …
  input_tokens INTEGER, output_tokens INTEGER,
  cache_read_tokens INTEGER, cache_write_tokens INTEGER,
  requests INTEGER,
  cost_usd REAL, cost_source TEXT,   -- 'provider' | 'estimated' | 'unknown'
  project TEXT NULL,             -- e.g. Claude Code project or OpenAI project id
  dedupe_key TEXT UNIQUE         -- upsert key, see below
)
CREATE INDEX ix_usage_time ON usage_records(ts_start);
CREATE INDEX ix_usage_conn_time ON usage_records(connection_id, ts_start);

schema_migrations(version INTEGER PK, applied_at INTEGER)
```
- `dedupe_key` for an API bucket is `conn|model|project|ts_start|bucket_ms` (upsert replaces it). For a log event it is `conn|message_id` (insert-or-ignore).
- **Time zones**: store UTC. Prefer **hourly** buckets from providers so that "day" and "week" can be computed in the *user's* timezone. Daily UTC buckets would be wrong by up to a day for anyone outside UTC. The week start (Mon/Sun) is a setting.
- Model names are normalized (`claude-sonnet-4-5-20250929` → family `claude-sonnet-4.5`), and the raw name is kept.

### 6.3 Secrets
- Primary store: the OS keychain (`service = "ai-usage-dashboard"`, `account = <connection id>:<field>`).
- Fallback (headless Linux without libsecret): `secrets.json` with mode 0600 and a visible warning in the UI.
- Environment variables override (`AIUSAGE_OPENAI_ADMIN_KEY`, etc.) for headless or CI use.
- The database never holds secrets, so it is safe to share or back up.

### 6.4 Pricing
- A bundled `prices.json` (per model: input, output, cache read and cache write per million tokens) with a date stamp.
- Optional "refresh prices" from a public source such as LiteLLM's `model_prices_and_context_window.json`, cached in the data dir.
- Costs reported by a provider always win over estimates, and the UI marks which numbers are estimates.

## 7. API surface (v1)
| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | version, data dir, sync status |
| GET | `/api/providers` | connector catalog + config schemas |
| GET / POST | `/api/connections` | list / create (with validation) |
| PATCH / DELETE | `/api/connections/:id` | edit, enable or disable, remove (option to keep history) |
| POST | `/api/connections/:id/test` | validate the credentials |
| POST | `/api/sync` | sync all connections or one |
| GET | `/api/usage?from&to&granularity=day\|week\|month&groupBy=model\|provider\|connection&tz=` | time series + totals |

## 8. Repository layout
```
ai-usage-dashboard/      # one npm package, no monorepo
├─ src/cli.ts            # the `ai-usage` command: local server + opens browser
├─ web/                  # React UI, built by Vite into dist/web
├─ docs/ARCHITECTURE.md
└─ package.json
```
Folders (storage, connectors, secrets, …) are added only when the code for them is written.
React is a devDependency: Vite bundles it, so users install only the server packages.

## 9. Roadmap
| Phase | Scope |
|-------|-------|
| **M0 – Skeleton** (this commit) | CLI starts the server and opens the browser with a placeholder page |
| **M1 – First data** | SQLite migrations, keychain secrets, Claude Code + Codex log connectors (no keys needed, instant value), pricing estimates, `/api/usage` |
| **M2 – Provider APIs** | OpenAI Admin and Anthropic Admin connectors, connection management API, sync engine with backfill and backoff |
| **M3 – UI** | Connect flow, dashboard views (day/week/month, by model/provider), sync status |
| **M4 – Open-source release** | README, CONTRIBUTING (how to add a connector), CI (typecheck and build on win/mac/linux), npm publish, LICENSE |
| Later | OpenRouter, Gemini (GCP), proxy mode, budgets and alerts, CSV export, scheduled background sync |

## 10. Open questions
1. **Package name / command**: `ai-usage-dashboard` with bin `ai-usage`? Check that it is free on npm before publishing.
2. **License**: MIT is the usual choice for tools like this.
3. **Must-have providers for v1**: confirm the M1/M2 order (local logs first, then OpenAI and Anthropic admin APIs).
4. **Do users have Admin keys?** Individual (non-org) Anthropic accounts can't use the Admin API. For them, the local-log and proxy sources matter more.
