# job-crm

Local-first job search CRM. The agreed v1 design is in [`docs/DESIGN.md`](docs/DESIGN.md).

## Setup

Uses **npm** (Node 22+). `better-sqlite3` and `esbuild` install scripts are approved in `package.json` (`allowScripts`).

```sh
npm install
npm run seed     # load Companies from data/seed (see data/seed/README.md for source + license)
npm run sync     # fetch Greenhouse, Lever and Ashby boards, store Jobs passing the loose filter
npm run dev      # http://localhost:3000 — the Feed
```

The SQLite database lives at `data/job-crm.db` (git-ignored). Set `JOB_CRM_DB=/path/to/file.db` to use another file.

## Scheduling and notifications

`npm run schedule:install` installs launchd jobs (sync at 7:00 AM and 1:00 PM, nightly backup, monthly discovery). After each scheduled sync, one macOS notification reports new Jobs at or above the fit threshold set on `/settings`.

Clicking the notification opens the filtered Feed at `http://localhost:3000/...` (override with `JOB_CRM_URL`). Two things are needed for that:

- **`terminal-notifier`** (`brew install terminal-notifier`). Without it the notification falls back to `osascript`, which shows the message but can't attach a click action, so clicking does nothing.
- **The app running** (`npm run dev` or `npm run start`). launchd only runs the sync script, not the web app; if nothing is listening on port 3000 the click opens a dead page.

## Tests

```sh
npm test           # core tests: temp SQLite + port fakes, no network
npm run test:smoke # opt-in: hits real ATS APIs (SMOKE=1)
npm run typecheck
```

## Layout

- `src/core/` — the **CRM core**. All behaviour lives here. `createCrm` in `crm.ts` composes cohesive modules (`companies`, `sync`, `fit`, `feed`, `applications`, `notes-contacts`, `tailor-and-apply`, `backup`), each built from one `CoreContext` (`db`, `ports`, `userId`). It reaches outside systems only through the ports in `ports.ts` (HttpClient, Clock, Notifier, TailoringProvider, FileSystem, DatabaseSnapshot) and takes the database as a connection; `src/server/database.ts` opens it.
  - `ats/` — one client per ATS, each normalizing its board into `NormalizedJob`; register new ones in `ats/index.ts`.
  - `loose-filter.ts` — what gets stored at sync time (US-location rules; title keywords and extra locations are a Setting, editable on `/settings`).
  - `settings.ts` — typed key/value Settings.
  - `db/schema.ts` — Drizzle schema (Postgres-compatible; every user-owned row has `userId`). After editing it run `npm run db:generate`; migrations in `drizzle/` are applied on open.
- `src/adapters/` — real port implementations. `src/server/crm.ts` is the composition root used by the app and scripts.
- `src/test/` — `harness.ts` (`createTestCrm()`), port fakes, and replay fixtures recorded from real ATS responses.
- `src/app/` — Next.js UI (thin caller of the core). `src/ui/` — base components; tokens in `src/app/globals.css`.
- `scripts/` — standalone entry points (seed, sync, backup, discover, import-resumes, schedule). Each is a thin caller of the core.
