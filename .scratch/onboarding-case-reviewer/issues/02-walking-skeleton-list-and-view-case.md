# 02: Walking skeleton — list and view a predefined synthetic case

**What to build:** A user opens the web app, sees a list of predefined synthetic onboarding cases, and opens one to view its details (customer profile, identity, address, employment/company, supporting document metadata, basic risk indicators).

This slice stands up every layer once: React + TypeScript + Vite frontend, a Node.js + TypeScript API with a small HTTP layer (no NestJS), a shared contracts package with Zod schemas used by both sides, and the cases/documents tables on the already-linked Neon Postgres. The Neon connection strings are in `.env.local` as `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct, for migrations). Neon's free compute sleeps when idle, so connection timeouts must tolerate a cold start.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Migrations create the case and document tables against the unpooled connection
- [x] A seed script loads at least three synthetic cases (no real names, IDs, addresses, or documents)
- [x] `GET /api/cases` and `GET /api/cases/:caseId` return data validated against the shared Zod schemas
- [x] The web app lists cases and shows one case's details
- [x] A test runner (Vitest or Jest) is set up with at least one API test against the case endpoints
- [x] An `.env.example` lists every required variable name without values

## Comments

- **Layout:** npm workspaces `packages/contracts` (`@onboarding/contracts`, Zod schemas and types, consumed as TypeScript source with no build step), `apps/api` (`@onboarding/api`, Fastify), `apps/web` (`@onboarding/web`, Vite + React). The API runs through `tsx` and loads `.env.local` with `node --env-file-if-exists`. Vitest loads it with `process.loadEnvFile`.
- **Scripts (repo root):** `npm install`, `npm run db:migrate`, `npm run db:seed`, `npm run dev:api` (port 3001), `npm run dev:web` (Vite proxies `/api` to 3001), `npm test`, `npm run typecheck`.
- **Migrations:** plain SQL in `apps/api/migrations/NNNN_name.sql`, applied in name order by `runMigrations(pool)` (`apps/api/src/persistence/migrate.ts`). Each file runs in its own transaction and is recorded in `schema_migrations`. The CLI uses `DATABASE_URL_UNPOOLED`. Tables are unqualified, so they land in the first schema on `search_path`. Ticket 03 should add the LangGraph checkpointer `setup()` next to the runner (ADR 0002).
- **DB test isolation:** `apps/api/test/global-setup.ts` creates a `test_<random>` schema, migrates and seeds it, exposes its name through Vitest `provide`/`inject`, and drops only that schema at teardown, including when setup fails. Tests connect with `createTestPool(schema)`, which uses the **unpooled** URL because Neon's pooler does not accept the startup `search_path` option. New DB tests should use `inject("testSchema")` and `createTestPool`.
- **Seed:** three cases, `SYN-0001` to `SYN-0003`, with fixed UUIDs (`c0000000-…`) and `ON CONFLICT DO NOTHING`, so re-running is safe. SYN-0003 deliberately has a date-of-birth mismatch on its licence and a high-risk-jurisdiction flag. Ticket 12 should extend `seedCases` in `apps/api/src/persistence/seed.ts`.
- **Data shape:** case sections (profile, identity, address, employment, risk indicators) are JSONB columns validated by the contracts. Documents are a relational table whose `metadata` JSONB holds `issueDate`, `expiryDate`, and `extractedFields`. I left out a case `status` column because no ticket defines its values yet.
- **Deviations:** the spec names the direct URL `DATABASE_URL_DIRECT`; this repo uses `DATABASE_URL_UNPOOLED`. `.gitignore` gained `!.env.example` (because `.env.*` was hiding it) and `dist/`. The web UI uses simple component state instead of a router; add a router when execution pages arrive. The `pg` driver prints an SSL-mode deprecation warning on connect, which is harmless; set `NODE_NO_WARNINGS=1` to silence it.
- Before the first migration, `public` contained no tables (the other schema is `neon_auth`). It now holds `cases`, `documents`, and `schema_migrations`.
