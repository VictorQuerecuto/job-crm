# job-crm

Local-first job search CRM. The agreed v1 design is in [`docs/DESIGN.md`](docs/DESIGN.md).

## Setup

Uses **npm** (Node 22+). `better-sqlite3` and `esbuild` install scripts are approved in `package.json` (`allowScripts`).

```sh
npm install
npm run seed     # load Companies from data/seed (see data/seed/README.md for source + license)
npm run sync     # fetch Greenhouse boards, store Jobs passing the loose filter
npm run dev      # http://localhost:3000 — the Feed
```

The SQLite database lives at `data/job-crm.db` (git-ignored). Set `JOB_CRM_DB=/path/to/file.db` to use another file.

## Tests

```sh
npm test           # core tests: temp SQLite + port fakes, no network
npm run test:smoke # opt-in: hits real ATS APIs (SMOKE=1)
npm run typecheck
```

## Layout

- `src/core/` — the **CRM core**. All behaviour lives here (`createCrm` in `crm.ts`). It reaches outside systems only through the ports in `ports.ts` (HttpClient, Clock, Notifier, TailoringProvider, FileSystem) and takes the database as a connection.
  - `ats/` — one client per ATS, each normalizing its board into `NormalizedJob`; register new ones in `ats/index.ts`.
  - `loose-filter.ts` — what gets stored at sync time.
  - `db/schema.ts` — Drizzle schema (Postgres-compatible; every user-owned row has `userId`). After editing it run `npm run db:generate`; migrations in `drizzle/` are applied on open.
- `src/adapters/` — real port implementations. `src/server/crm.ts` is the composition root used by the app and scripts.
- `src/test/` — `harness.ts` (`createTestCrm()`), port fakes, and replay fixtures recorded from real ATS responses.
- `src/app/` — Next.js UI (thin caller of the core). `src/ui/` — base components; tokens in `src/app/globals.css`.
- `scripts/` — standalone entry points (seed, sync).
