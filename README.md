# SettleUp Backend

The API service for **SettleUp** — a ledger-style app for splitting shared
expenses. Record who paid and what each person consumed, see who owes whom as
a single net balance per group, and settle up in exact integer cents.

**Live frontend:** https://settleup.svxtech.in · **This API in production:**
deployed on Render (see [Deployment](#deployment))

> This backend is one half of SettleUp. The frontend lives in the separate
> `SettleUp-Frontend` repository; there is no root `package.json` or
> workspace — run every command in this README from inside `backend/`.

## Features

- **Session auth** — register with email verification, login/logout, invite
  acceptance; passwords hashed with argon2id, sessions are opaque tokens
  stored only as hashes in an `httpOnly` cookie.
- **Groups & members** — named groups, reusable one-to-one `DIRECT` splits,
  member add/remove, group rename, archival when a group drops below two
  active members.
- **Expenses** — `EQUAL` and `EXACT` splits in integer cents, categories,
  edit/delete with activity tracking.
- **Balances, always derived** — net balances are computed on read from
  expenses, splits, and settlements; never stored, so they can’t drift.
- **Settlements** — deterministic debt simplification (preview, then execute;
  settling locks the covered expenses).
- **People search & invitations** — throttled user search by name/email,
  email invitations that create shadow users who claim the account on accept.
- **Activity feed & analytics** — transaction-scoped audit events per group
  and globally; per-user spend analytics by category or month.
- **Per-group currency** — one currency per group from a curated 25-code
  whitelist (all 2-decimal), EUR default; editable until the first expense,
  then locked; DIRECT splits default to the caller's profile currency with
  Q16 sticky/adopt reuse rules.
- **User default currency** — persisted at registration and invite acceptance
  (valid code wins / invalid preserves EUR), editable on the profile page
  (`PATCH /auth/me`).
- **Transactional email** — branded HTML + plain-text templates for
  verification and invitations, delivered over Resend’s HTTPS API or SMTP.

## Tech stack

| Layer | Choice |
| --- | --- |
| Runtime | Node.js 24, ESM (`"type": "module"`) |
| Framework | NestJS 12 (`@nestjs/platform-express`) |
| Database | PostgreSQL 16 via Knex 3 + `pg` |
| Auth | Argon2id passwords, opaque hashed session/email tokens |
| Mail | `@nestjs/mail` — Resend API / SMTP transports, file templates |
| Validation | Standard Schema–compatible pipes available; services also validate defensively (trimmed names, amounts, membership) |
| Tests | Vitest (unit, co-located) + Vitest/supertest (e2e) |
| Lint/format | Oxlint (type-aware) + Prettier |
| API docs | OpenAPI via `@nestjs/swagger` (disabled in production by default) |

## Quick start

### Prerequisites

- Node.js 24 and npm
- PostgreSQL 16 locally, **or** Docker (`docker-compose.yml` provides dev
  and test databases plus a Mailpit mail catcher)

### 1. Configure environment

```bash
cp .env.example .env   # PowerShell: Copy-Item .env.example .env
```

Edit `.env` (never commit it) — at minimum `DATABASE_URL`, `APP_URL`, and
mail settings (see [Environment variables](#environment-variables)). The
example defaults assume Postgres on `localhost:5432` (dev) and
`localhost:5433` (test), user/password/db `settleup`.

### 2. Install, migrate, seed, run

```bash
npm install
npm run migrate:latest   # creates all tables
npm run seed:run         # seeds the 10 default categories
npm run start:dev        # watch mode on PORT (default 3000)
```

```bash
curl http://localhost:3000/
# Hello World!  (scaffold root route; domain routes are under /auth, /groups, …)
```

### Local services with Docker

```bash
docker compose up -d     # postgres :5432, postgres_test :5433, mailpit :1025/:8025
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run build` | `nest build` → `dist/` (copies mail templates as assets) |
| `npm run start:dev` | `nest start --watch` |
| `npm run start:prod` | `node dist/main` |
| `npm run migrate:latest` / `migrate:rollback` | Knex migrations for the selected environment |
| `npm run seed:run` | Seed default categories (idempotent) |
| `npm run db:clear` | Truncate every table except `categories` (and Knex bookkeeping); `--dry-run`, `--env=`, `--force` for production — see `scripts/clear-database.mjs` |
| `npm test` | Unit tests — Vitest over co-located `src/**/*.spec.ts` (no DB needed) |
| `npm run test:e2e` | E2E tests — boots `AppModule` against the test DB |
| `npm run lint` | `oxlint --type-aware src/ test/` |
| `npm run format` | Prettier on `src/` and `test/` |
| `npm run openapi:generate` | Build + write `../frontend/src/api/generated/openapi.json` |

> **Lint note (Windows):** on some machines Application Control blocks
> `tsgolint.exe`, so `--type-aware` lint fails to start. Fallback:
> `npx oxlint src/ test/`.

## Environment variables

From `backend/.env.example` (copy to `.env`; never commit real secrets):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Dev/production Postgres URL (required in production; dev falls back to `postgres://settleup:settleup@localhost:5432/settleup`) |
| `TEST_DATABASE_URL` | Test Postgres URL for e2e (default `…@localhost:5433/settleup_test`) |
| `PORT` | HTTP listen port (default 3000; typically set by the host) |
| `NODE_ENV` | `development` \| `test` \| `production` — selects Knex config, `Secure` cookie flag, and mail test-capture |
| `APP_URL` | Frontend base URL used in email links (default `http://localhost:5173`) |
| `RESEND_API_KEY` | Resend API key — preferred mail path (HTTPS API, works where SMTP ports are blocked) |
| `MAIL_URL` | SMTP URL fallback, e.g. `smtp://resend:<api-key>@smtp.resend.com:587` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | Direct SMTP settings fallback (e.g. local Mailpit) |
| `MAIL_FROM` | Sender, e.g. `SettleUp <no-reply@your-domain.com>` — must be on a provider-verified domain |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` | NestJS Observe telemetry pair (`npx @nestjs/observe link`); the app is unlinked and silent until set |
| `SWAGGER_ENABLED` | Force-enable API docs in production (`1`); docs are on by default outside production |

Mail transport precedence (`src/mail/mail.module.ts`): **test** → in-memory
capture; **`RESEND_API_KEY`** → Resend HTTPS API; **`MAIL_URL`** → SMTP;
**`SMTP_HOST…`** → SMTP. Outside tests, missing `MAIL_FROM`/mail config
fails fast at startup with an explanatory error.

## Architecture

```
Browser ──HTTPS──▶ Netlify (frontend + /api proxy) ──▶ Render (this API) ──▶ Neon Postgres
                                                              │
                                                              └─HTTPS─▶ Resend API (mail)
```

Feature modules under `src/`, wired in `src/app.module.ts` (plus a global
throttler guard, 120 req/60s):

| Module | Responsibility |
| --- | --- |
| `database` | Knex instance under the `KNEX` token (`database.tokens.ts`); per-`NODE_ENV` config in `knex.config.ts`; migrations + seeds |
| `auth` | Register/verify/login/logout/me/accept-invite, `PATCH /auth/me` for
  name/default-currency edits, session cookies, `AuthGuard`/`CurrentUser`,
  argon2id, token hashing |
| `users` | `GET /users/search` (throttled 30/min; `@` queries are exact-email matches) |
| `invitations` | `POST /invitations` — invite by email (optionally into a group); creates shadow user + token, mails the link |
| `groups` | Group create/detail/rename, per-group currency (editable until first
  expense, then locked), `DIRECT` reuse with Q16 rules, membership,
  archival; balances via `balances.service.ts` |
| `categories` | `GET /categories` (seeded list) |
| `expenses` | Expense CRUD with `EQUAL`/`EXACT` splits (`split.ts`) |
| `settlements` | Debt-simplification preview + execution; covered expenses lock |
| `analytics` | `GET /analytics/me` — caller’s consumed spend by category/month,
  filterable by `?currency=` (defaults to the caller’s profile currency) |
| `activity` | Transaction-scoped event recording + group/global feeds |
| `mail` | `AuthMailService` (verify/invite) over `@nestjs/mail` with file templates (`src/mail/templates/`, shared `layout`) |

Key patterns:

- **Money is integer cents.** Amounts are Postgres `bigint` (`pg` returns
  strings; repositories convert at the boundary with `Number(...)`). No
  floating-point money anywhere; totals are capped at `1_000_000_000_000`.
- **Balances are derived, never stored** — recomputed from expenses/splits/
  settlements on every read.
- **Sessions are opaque cookies** — `sid`, `httpOnly`, `SameSite=Lax`,
  `Secure` in production, 7-day `maxAge`. Only SHA-256 hashes of session and
  email-verification/invite tokens are stored.
- **Activity is transaction-scoped** — `ActivityService.record(tx, …)` runs
  in the same Knex transaction as the mutation.
- **DIRECT reuse is lock-guarded** — a canonical sorted `direct_key` plus
  `pg_advisory_xact_lock` guarantees exactly one active 1:1 group per pair.
- **Settlement simplification is deterministic** — creditors/debtors sorted
  by amount then user id, so identical balances yield identical transfers.
- **ESM rules** — relative imports end in `.js`; use `import.meta.dirname`
  (no `__dirname`); tests use Vitest (`vi.fn()`, globals), not Jest.

## API surface

Authoritative contract: the OpenAPI document at
`frontend/src/api/generated/openapi.json` (regenerate with
`npm run openapi:generate`, then `npm run generate:api` in the frontend).
All routes except register/verify/login/accept-invite require the session
cookie; money fields are integer cents.

- **Auth:** `POST /auth/register` (`defaultCurrency?`), `POST /auth/verify-email`,
  `POST /auth/login`, `POST /auth/logout` (204), `POST /auth/accept-invite`
  (`defaultCurrency?`), `GET /auth/me`, `PATCH /auth/me` (`name?`,
  `defaultCurrency?`)
- **Users:** `GET /users/search?q=…`
- **Invitations:** `POST /invitations` `{email, groupId?}`
- **Groups:** `POST/GET /groups` (`currency?` body field), `GET /groups/:id`,
  `PATCH /groups/:id` (`currency?` / rename; currency locked after first
  expense), `GET /groups/:id/balances`, `POST /groups/:id/members`,
  `DELETE /groups/:id/members/:userId` (204)
- **Categories:** `GET /categories`
- **Expenses:** `POST/GET /groups/:id/expenses`, `PATCH /expenses/:id`,
  `DELETE /expenses/:id` (204) — `EQUAL` (remainder to first participant) or
  `EXACT` (shares must sum to the total)
- **Settlements:** `GET /groups/:id/settlements/preview`, `POST /groups/:id/settlements`
- **Activity:** `GET /groups/:id/activity`, `GET /activity` (paginated)
- **Analytics:** `GET /analytics/me?currency=&from=&to=&groupBy=category|month`
  (`currency` defaults to the caller's profile currency)

## Email

Two transactional mails, both rendered from
`src/mail/templates/` (`verify-email`, `invite`, each `.html` + `.txt`,
wrapped in a shared branded `layout`) via `@nestjs/mail`’s
`FileTemplateEngine`:

- **Verify** — on registration; `${APP_URL}/verify-email?token=…`, 7-day expiry.
- **Invite** — from `POST /invitations`; `${APP_URL}/accept-invite?token=…`,
  7-day expiry; shows the inviter’s name when known.

Delivery (see precedence above): Resend HTTPS API when `RESEND_API_KEY` is
set — **required on hosts that block outbound SMTP**, such as Render’s free
tier (ports 25/465/587 are blocked there; SMTP connects time out) — otherwise
SMTP via `MAIL_URL`/`SMTP_*` (e.g. a local Mailpit). Sends happen after the
DB transaction commits and are retried by the mailer (3 attempts, backoff);
a mail failure surfaces as a request error while the account/invite already
exists and can be re-sent by retrying.

In tests (`NODE_ENV=test`) mail is captured in memory
(`InMemoryMailTransport`) — no files, no network.

## Deployment

Production runs on **Render** (free web service) with **Neon** Postgres and
the Netlify-hosted frontend proxying `/api` here (see the frontend README).
The exact setup that works:

- **Build command:** `npm install --include=dev && npm run build`
  (`--include=dev` is required: `NODE_ENV=production` makes npm skip
  devDependencies, and `nest build` needs `@nestjs/cli`).
- **Start command:**
  `npx --knexfile dist/database/knex.config.js migrate:latest && … seed:run && node dist/main`
  — migrations/seeds are idempotent, so every boot self-migrates.
- **Env:** `NODE_ENV=production`, `DATABASE_URL`, `APP_URL=https://<your-domain>`,
  `RESEND_API_KEY` (+ `MAIL_FROM`), `PORT` provided by the platform.
- **Health check:** `/`.
- **Free-tier caveats:** the instance sleeps when idle (first request after
  idle cold-starts in ~30–60s) and outbound SMTP is blocked — hence the
  Resend API transport above.

Knex config note: migration/seed directories are resolved relative to the
config file (`import.meta.dirname`) with extension filtering (`.ts` in
`src`, `.js` in `dist`), so the compiled `--knexfile dist/…` invocation
works from any working directory.

## Testing

- **Unit:** `npm test` — Vitest over co-located `src/**/*.spec.ts`, no DB
  needed. Currently **131 tests / 15 files**.
- **E2E:** `npm run test:e2e` — boots `AppModule` (supertest) against the
  test DB selected by `TEST_DATABASE_URL` (`NODE_ENV=test`); mail is captured
  in memory. Currently **41 tests / 11 files**. Set up once with
  `npx knex migrate:latest --env test`, then `npm run test:e2e`.

## Troubleshooting

- **`nest: not found` in a production build** — devDependencies were skipped;
  use `npm install --include=dev` in the build command (see Deployment).
- **Mail connect timeouts to `smtp.resend.com:587`** — your host blocks
  outbound SMTP (Render free tier does). Set `RESEND_API_KEY` to use the
  HTTPS API transport instead.
- **`ENOENT …/dist/database/dist/database/migrations`** — an old relative
  Knex path; fixed by resolving directories from the config file location.
- **504s on the first request after idle** — free-tier cold start exceeding
  the proxy’s timeout; retry, or keep the service warm / upgrade the instance.
- **Type-aware lint won’t start on Windows** — Application Control may block
  `tsgolint.exe`; use `npx oxlint src/ test/` as the fallback.

## Known limitations

- `APP_CURRENCY` is declared in `.env.example` but not yet read by any code.
- The app sends no telemetry until linked to NestJS Observe
  (`npx @nestjs/observe link`).
- Free-tier hosting sleeps when idle; there is no background-job/scheduler
  infrastructure (all work is request-scoped).
