# SettleUp Backend

NestJS 12 (ESM) API for SettleUp v1 expense splitting: session auth, groups
(including reusable 1:1 `DIRECT` splits), categories, expenses, settlements,
activity feed, and per-user analytics. Data is stored in PostgreSQL via Knex;
money is integer cents and balances are always derived, never stored.

## Prerequisites

- Node.js 24 (the developed/tested version; `package.json` declares
  `@types/node ^24` and no `engines` field) and npm.
- PostgreSQL 16 locally, **or** Docker with `docker-compose.yml` (below).
- There is **no root `package.json`**: this repo has independent `backend/`
  and `frontend/` apps. Run every command in this README inside `backend/`
  (unless a step says otherwise).

## Quick start

```bash
cp .env.example .env   # PowerShell: Copy-Item .env.example .env
```

Edit `.env` (never commit it) so at least `DATABASE_URL`, `TEST_DATABASE_URL`,
`PORT`, `APP_CURRENCY`, `APP_URL`, and `MAIL_FROM` match your setup — see
[Environment variables](#environment-variables). The shipped example URLs
assume Postgres on `localhost:5432` (dev) and `localhost:5433` (test) with
user/password/db `settleup`/`settleup`/`settleup` and `settleup_test`.

```bash
npm install
npm run migrate:latest   # dev database; creates all tables
npm run seed:run         # seeds the 10 default categories (food, groceries, ...)
npm run start:dev        # watch mode on PORT (default 3000)
```

Verify the scaffold root route still responds (domain routes are added by
feature modules, see [API surface](#api-surface)):

```bash
curl http://localhost:3000/
# Hello World!
```

Generate the OpenAPI document (builds first, then runs
`scripts/generate-openapi.mjs`, which boots the built app with
`NO_LISTEN=1` and calls `SwaggerModule.createDocument`):

```bash
npm run openapi:generate
# writes ../frontend/src/api/generated/openapi.json
```

The frontend then regenerates its typed client from that file with its own
`generate:api` script (`(cd ../frontend && npm run generate:api)`).

## Scripts

All scripts are from `backend/package.json`. Run them from `backend/`.

| Script | What it does |
| --- | --- |
| `npm run build` | `nest build` → `dist/` |
| `npm start` | `nest start` (single run) |
| `npm run start:dev` | `nest start --watch` |
| `npm run start:debug` | `nest start --debug --watch` |
| `npm run start:prod` | `node dist/main` |
| `npm run deploy` | `nest deploy` |
| `npm run migrate:latest` | `knex migrate:latest` (dev env by default) |
| `npm run migrate:rollback` | `knex migrate:rollback` |
| `npm run seed:run` | `knex seed:run` (categories seed) |
| `npm run openapi:generate` | `npm run build && node scripts/generate-openapi.mjs`; writes `../frontend/src/api/generated/openapi.json` |
| `npm test` | Vitest unit tests: `vitest run` over co-located `*.spec.ts` in `src/` |
| `npm run test:watch` / `test:cov` / `test:debug` | Vitest watch / coverage / `--inspect-brk --no-file-parallelism` variants |
| `npm run test:e2e` | Vitest e2e: `--config ./vitest.config.e2e.ts` over `test/*.e2e-spec.ts` (supertest against `AppModule`, needs the test DB — see [Testing](#testing)) |
| `npm run lint` | `oxlint --type-aware src/ test/` |
| `npm run format` | Prettier `--write` on `src/**/*.ts` and `test/**/*.ts` only |

> **Lint note (Windows):** on some machines Application Control blocks
> `tsgolint.exe`, so `--type-aware` lint fails to start. The fallback is
> plain oxlint without type-awareness: `npx oxlint src/ test/`.

## Environment variables

From `backend/.env.example` (copy it to `.env`; never commit `.env`).

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Dev/production Postgres URL (dev default in `knex.config.ts`: `postgres://settleup:settleup@localhost:5432/settleup`) |
| `TEST_DATABASE_URL` | Test Postgres URL for e2e (default: `postgres://settleup:settleup@localhost:5433/settleup_test`) |
| `PORT` | HTTP listen port; `src/main.ts` uses `process.env.PORT ?? 3000` |
| `APP_CURRENCY` | Example sets `USD`. Declared in `.env.example` but **not read anywhere in `src/` yet** |
| `APP_URL` | Base URL used in email links (`APP_URL` or `http://localhost:5173` in `src/mail/auth-mail.service.ts`); e.g. verify/invite links point at the frontend |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` | NestJS Observe telemetry key pair. Run `npx @nestjs/observe link` to populate them locally. Until `OBSERVE_APP_KEY` is set the app is unlinked and sends no telemetry |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Placeholders for the Mailpit SMTP server in `docker-compose.yml` (host `localhost`, port `1025`). **Not read by the current code** — mail uses the file transport (see [Email](#email)) |
| `MAIL_FROM` | Sender identity passed to `@nestjs/mail` (default `SettleUp <no-reply@settleup.local>`) |

`NODE_ENV` is not in `.env.example` but selects the Knex config
(`development` / `test` / `production` in `src/database/knex.config.ts`) and
turns on the `Secure` cookie flag in production.

## Local services (Docker Compose)

`docker-compose.yml` defines three services:

| Service | Image | Ports | Notes |
| --- | --- | --- | --- |
| `postgres` | `postgres:16-alpine` | `5432:5432` | Dev DB `settleup`, user/password `settleup`/`settleup` |
| `postgres_test` | `postgres:16-alpine` | `5433:5432` | Test DB `settleup_test`, same credentials |
| `mailpit` | `axllent/mailpit:latest` | `1025` (SMTP), `8025` (UI) | Available, but the app does not send SMTP yet |

```bash
docker compose up -d
```

Docker may be unavailable on your machine. A locally installed Postgres works
the same way — just point `DATABASE_URL` / `TEST_DATABASE_URL` at it (dev and
test databases on whatever ports you run them).

## Architecture

Feature modules under `src/` (wired together in `src/app.module.ts`, which
also registers `ObserveModule` and a global `@nestjs/throttler` guard —
120 requests/60s by default):

| Module | Responsibility |
| --- | --- |
| `database` | Knex instance provided under the `KNEX` token (`src/database/database.tokens.ts`), resolved per `NODE_ENV`; owns shutdown disposal, migrations, seeds |
| `auth` | Register/verify-email/login/logout/me/accept-invite, session cookies, `AuthGuard`/`CurrentUser`, argon2id password hashing, opaque-token hashing |
| `users` | `GET /users/search` (throttled to 30/min) |
| `invitations` | `POST /invitations`: invite by email, optionally into a group; creates the invited user/token and mails the link |
| `groups` | Group CRUD, membership add/remove, derived balances; `DIRECT` creation reuses an existing active 1:1 group (see below) |
| `categories` | `GET /categories` (seeded list) |
| `expenses` | Expense create/list/update/delete with `EQUAL`/`EXACT` splits (`src/expenses/split.ts`) |
| `settlements` | Settlement preview (deterministic simplification) and execute (recorded transfers) |
| `analytics` | `GET /analytics/me`: caller's consumed spend grouped by category or month |
| `activity` | Transaction-scoped activity-event recording plus group/global feeds |
| `mail` | `AuthMailService` (verify + invite emails) over `@nestjs/mail` file transport |

Key patterns to know before changing code:

- **Repositories over a `KNEX` token.** Services inject `@Inject(KNEX)`
  (`Knex` instance) and pass transactions explicitly; repositories in
  `src/database/rows.ts`-typed rows. All row interfaces (users, sessions,
  groups, expenses, settlements, activity, …) live in `src/database/rows.ts`.
- **Migrations** run through the root `knexfile.ts`, which re-exports
  `src/database/knex.config.ts`. That config hand-loads `.env`, defines
  `development`/`test`/`production` environments, and points migration/seed
  directories at `src/database/migrations` + `src/database/seeds`
  (`dist/...` in production).
- **Money is integer cents.** Amount columns are Postgres `bigint`; `pg`
  returns them as strings (typed `string` in `rows.ts`), repositories
  convert with `Number(...)` at the boundary, and domain code treats amounts
  as safe-integer `number`s (`validateTotalAmountCents` caps at
  `1_000_000_000_000`). There is no JS `BigInt` arithmetic in `src/`.
- **Sessions are opaque cookies.** `sid` cookie is `httpOnly`,
  `SameSite=Lax`, `Secure` only in production, 7-day `maxAge`
  (`src/auth/auth.controller.ts`). Only SHA-256 hashes of tokens are stored
  (`src/auth/crypto.ts`); passwords use **argon2id**.
- **Activity is transaction-scoped.** Mutating services call
  `ActivityService.record(tx, …)` inside the same Knex transaction as the
  change, so events and data commit or roll back together.
- **DIRECT reuse is lock-guarded.** Creating a 1:1 split sorts the two user
  ids into a `direct_key`, takes `pg_advisory_xact_lock` on it
  (`src/groups/groups.repository.ts`), and returns the existing active
  `DIRECT` group if one exists instead of duplicating it.
- **Settlement simplification is deterministic.** `simplifyDebts`
  (`src/settlements/simplify.ts`) sorts creditors/debtors by amount, then by
  user id, so identical balances always produce identical transfers.
- **ESM rules.** `"type": "module"`: relative imports must end in `.js`,
  `__dirname` does not exist (use `import.meta.dirname`), and tests use
  Vitest globals with `vi.fn()` mocks, not Jest.

## API surface

Summary only — the authoritative contract is the generated OpenAPI document
(`../frontend/src/api/generated/openapi.json`). Money fields are integer
cents (`amountCents`, `netCents`, …); balances are computed on read from
expenses, splits, and settlements, never stored. All routes except `auth`
register/verify/login/accept-invite require the session cookie
(`AuthGuard`).

- **Auth** (`src/auth/auth.controller.ts`): `POST /auth/register`,
  `POST /auth/verify-email`, `POST /auth/login`, `POST /auth/logout` (204),
  `POST /auth/accept-invite`, `GET /auth/me`.
- **Users**: `GET /users/search?q=…` — find people by email/name fragment.
- **Invitations**: `POST /invitations` — invite by email, optionally with
  `groupId`; mails an accept-invite link.
- **Groups**: `POST/GET /groups`, `GET /groups/:id`, `GET /groups/:id/balances`,
  `POST /groups/:id/members`, `DELETE /groups/:id/members/:userId` (204).
  Creating with `otherUserId` opens (or reuses) a `DIRECT` split.
- **Categories**: `GET /categories`.
- **Expenses**: `POST/GET /groups/:id/expenses`, `PATCH /expenses/:id`,
  `DELETE /expenses/:id` (204). Splits are `EQUAL` (remainder to the first
  participant) or `EXACT` (amounts must sum to `amountCents`).
- **Settlements**: `GET /groups/:id/settlements/preview` (proposed
  transfers), `POST /groups/:id/settlements` (execute/record them).
- **Activity**: `GET /groups/:id/activity` and `GET /activity`
  (paginated, `page`/`limit`).
- **Analytics**: `GET /analytics/me?from=&to=&groupBy=category|month`.
- **Scaffold**: `GET /` returns `Hello World!` (`AppController`/`AppService`).

## Email

Current state: `@nestjs/mail` with **`FileMailTransport`** writing `.eml`
files to `var/mail/` in dev (`src/mail/mail.module.ts`). There is no SMTP
sending yet — the `SMTP_*` variables in `.env.example` and the Mailpit
service in `docker-compose.yml` are placeholders for future use. Only two
mails exist today, both from `AuthMailService`:

- **Verify**: sent on registration; link `${APP_URL}/verify-email?token=…`,
  7-day expiry.
- **Invite**: sent by `POST /invitations`; link
  `${APP_URL}/accept-invite?token=…`, 7-day expiry.

To test a flow locally: trigger register/invite, open the newest file in
`var/mail/`, and extract the token from the link. The body is
quoted-printable encoded — strip soft line breaks (`=\n` / `=\r\n`) and
decode `=XX` escapes before copying the token, or the link will be broken.

## Testing

- **Unit** (`npm test`): Vitest config `vitest.config.ts` includes
  co-located `src/**/*.spec.ts` only — no database needed. Last verified
  run: **115 tests passed across 13 files**.
- **E2E** (`npm run test:e2e`): separate config `vitest.config.e2e.ts`
  includes `test/*.e2e-spec.ts` (11 files, 41 `it()` definitions at last
  run). They boot the full `AppModule` with supertest against a real
  Postgres selected by `TEST_DATABASE_URL` (Vitest sets
  `NODE_ENV=test`, which selects the `test` Knex config). E2E tests clean
  up their own rows; some seed categories themselves via
  `src/database/seeds/categories.seed.ts`.

Set up the test database before running e2e:

```bash
npx knex migrate:latest --env test
npm run test:e2e
```

Run a single unit file with `npx vitest run src/app.controller.spec.ts`.

## Known limitations

- **Email is dev-only.** Mail goes to `var/mail/*.eml` files via
  `FileMailTransport`; there is no SMTP delivery yet, despite the `SMTP_*`
  placeholders and Mailpit service.
- **Type-aware lint can be blocked** by Windows Application Control
  (`tsgolint.exe`); use the plain `npx oxlint src/ test/` fallback above.
- **The app is unlinked from NestJS Observe** until `OBSERVE_APP_KEY` /
  `OBSERVE_APP_SECRET` are set (run `npx @nestjs/observe link`); while
  unlinked it sends no telemetry.
- `APP_CURRENCY` is declared in `.env.example` but not yet read by any code.
