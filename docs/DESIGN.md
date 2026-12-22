# Job CRM — Design (v1)

Status: agreed 2026-12-21. Single user (Victor) for v1, built so it can become a multi-user product later.

## Goal

A hands-off job search tool. Jobs from Greenhouse, Lever and Ashby boards flow into a feed automatically. Victor triages the feed, saves the jobs he wants to pursue, tailors a resume with one click, applies himself, and tracks each application through to an outcome.

**v1 constraint: no running costs.** No paid APIs, no hosting.

## Stack

- **Next.js + TypeScript**, run locally at `localhost`.
- **SQLite via Drizzle ORM.** The schema stays Postgres-compatible so the database can move to Postgres later.
- **`userId` on every user-owned row**, hard-coded to a single user in v1, so accounts can be added later without a data migration. No login in v1.
- **Standalone Node scripts** (sync, discovery, backup, import) that share the app's database layer and are run by launchd.

## Domain model

| Entity | Purpose |
|---|---|
| **Company** | One ATS board: `ats` (greenhouse/lever/ashby/manual), `slug`, name, `source` (seed/commoncrawl/manual), `blocked`, `lastPolledAt`, `lastLiveAt`. |
| **Job** | A posting. ATS job id, title, location, remote flag, URL, **full description saved at sync time**, `postedAt`, `firstSeenAt`, `lastSeenAt`, `state` (`open`/`closed`), `fitScore`, `triage` (`new`/`seen`/`dismissed`/`saved`). |
| **Application** | Created only when a Job is saved. Holds the current `status`, the resume PDF path, `appliedAt` and `followUpOn`. |
| **StatusChange** | Append-only log: applicationId, from, to, timestamp. |
| **Contact** | Name, role, email, LinkedIn, company; linked to applications. |
| **Note** | Timestamped note on an application (it forms the timeline). |
| **SavedView** | A named set of feed filters. |
| **Setting** | Notification threshold, loose-filter config, staffing-agency blocklist, etc. |

**Job vs Application:** the feed holds many Jobs. The board shows only Applications, which are jobs Victor has chosen to pursue. Dismissed jobs stay hidden permanently, even if a later sync returns them again.

### Application statuses

```
Saved → Tailoring → Applied → Recruiter Screen → Interviewing → Offer → Accepted
                        (any point) → Rejected | Withdrawn | Ghosted
```

Every transition writes a `StatusChange` row, so time-in-stage and follow-up timing can be worked out.

## Feed (the core)

### Company discovery (automatic)
1. **Seed** the companies table once from public lists, if their licenses allow it: [ConorsCode/open-jobs-data](https://github.com/ConorsCode/open-jobs-data) and the [LastRound AI ATS directory](https://datahub.io/lastroundai-hiring-data/lastroundai-hiring-data/ats-directory).
2. **Monthly Common Crawl scan.** Query the public CDX index for `boards.greenhouse.io/*`, `job-boards.greenhouse.io/*`, `jobs.lever.co/*` and `jobs.ashbyhq.com/*`, then extract the slugs. Lever slugs are case-sensitive.
3. **Validate** each new slug against its ATS's public API and add it only if it responds. Boards that stay dead for a long time are marked inactive.
4. **Manual fallback:** paste a careers URL; the app detects the ATS and slug.

### Sync
- Public endpoints:
  - Greenhouse: `boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true`
  - Lever: `api.lever.co/v0/postings/{slug}`
  - Ashby: `api.ashbyhq.com/posting-api/job-board/{slug}`
- Runs on a **launchd schedule (7am and 1pm)** and from a manual Refresh button. Requests are rate-limited and run with bounded concurrency.
- **Loose filter at sync time:** location is US, Remote-US or Florida, and the title looks like engineering or development. Blocked companies and known staffing agencies are skipped. Only jobs that pass the filter are stored.
- A job that is missing from its board's response is marked `closed`. Its saved description stays, and any linked application shows the job as closed. Closed jobs are hidden from the feed.
- After each sync, a **macOS notification** reports the count of new jobs with fit ≥ threshold (a setting). Clicking it opens the feed filtered to those jobs.

### Triage UI
- Hard filters: title keywords to include or exclude, location, posted within N days.
- **Fit score (free and local, no LLM):** keyword and skill overlap between the posting text and terms taken from Victor's master profile. The feed sorts by this score.
- Saved views; a "new since last visit" marker; actions on each card: Save, Dismiss, Block company.
- **+ Add job:** paste a URL and description for postings on systems the feed doesn't cover (Workday, iCIMS, etc.).

## Tailoring

- Runs only when Victor clicks **Tailor** on an application. Tailoring is never automatic.
- **Provider interface** (`TailoringProvider`) so the engine can be swapped later:
  - **v1: `ClaudeCodeProvider`** runs `claude -p` with the existing `tailor-resume` skill in the background, passing the stored job description. It uses Victor's existing Claude plan, so there's no extra cost. The app records the resulting PDF path on the application. While it runs, the status is `Tailoring`.
  - **Fallback: manual bridge.** The app copies a ready-made prompt for Claude Code and watches `~/Downloads/Documents/Job Search/Resumes/` for the new PDF.
  - **Later (product): `ClaudeApiProvider`** with the profile stored in the database and Puppeteer/Playwright rendering.
- **Source of truth for facts:** `~/.claude/skills/tailor-resume/references/master-profile.md`. The app reads it to build fit-score keywords and shows it read-only on a Profile page.

## Apply flow

1. Opens the posting's application page in the browser.
2. Shows the tailored PDF in Finder so it can be dragged into the upload field.
3. Asks "Did you submit?" ✅ sets the status to `Applied` with today's date. ❌ makes no change. The app never marks an application Applied without confirmation.

## Data & operations

- The SQLite file lives in the project folder and is git-ignored.
- **Nightly backup** to `~/Downloads/Documents/Job Search/crm-backups/`, keeping the last 14.
- Tailored PDFs stay in the existing Resumes folder; the database stores their paths.
- **One-time import** of existing `Victor_Querecuto_Resume_<Company>_<Role>.pdf` files as Applications with status `Applied`, dated from the file. Statuses are then corrected by hand.
- launchd jobs: sync (twice daily), discovery (monthly), backup (nightly).

## UI design

The visual style takes inspiration from Perplexity's "Automate Your Job Search" page: calm, editorial and airy, a warm-paper look rather than a dense SaaS dashboard. Take inspiration only: don't copy their logo, wordmark, proprietary fonts or copy.

**Tokens**
| Token | Value | Use |
|---|---|---|
| `bg` | `#FAF8F5` | App background (warm off-white) |
| `surface` | `#FFFFFF` | Cards, panels |
| `surface-muted` | `#F3F0EA` | Soft blocks, hover, empty states |
| `border` | `rgba(28,28,28,0.08)` | 1px hairlines on cards and dividers |
| `border-strong` | `rgba(28,28,28,0.24)` | Focused inputs and fields |
| `ink` | `#0B2833` | Serif headings (deep teal-navy) |
| `text` | `#1C1C1C` | Body text |
| `text-muted` | `#6B6B6B` | Secondary text, metadata |
| `primary` | `#252525` | Primary buttons (pill, light text) |
| `primary-hover` | `#000000` | Primary button hover |
| `success` | green (check icons) | Done/positive states |
| `info-soft` | `#E8EFF2` | Neutral info pills (e.g. Remote), with `ink` text |
| `warning` / `warning-soft` / `warning-edge` | `#8A4B00` / `#FBECD3` / `#E8B86A` | Due follow-ups: pill text, pill tint, card accent edge |
| `danger` | `#A33A2A` | Form errors |
| `footer-dark` | `#15171B` | Optional dark band/sidebar accent |

**Typography**
- Headings: a serif (e.g. **Newsreader** or **Source Serif 4**), semibold, tight leading, `ink` colour. Large page titles, with smaller section titles.
- Body and UI: a clean sans (e.g. **Inter**), 14–16px, 400/500 weights.
- Meta labels: small uppercase text with wide letter-spacing, optionally monospace (like "DAILY · 8:00 AM"). Use for timestamps, ATS source and counts.

**Shape and space**
- Cards: white, 1px hairline border, 12–16px radius, no heavy shadows (at most a very soft one). Generous padding and whitespace.
- Buttons: pill-shaped (`radius: 9999px`). Primary is dark-filled; secondary is white with a hairline border.
- Inputs: a large rounded field with the action button inside it on the right (like the LinkedIn-URL field). Use this for search and "paste a URL".
- Icons: thin line icons (e.g. Lucide) at small sizes.
- Status: small pills with soft tinted backgrounds, plus green check rows for completed steps. Accordions use `+`/`×` toggles.

**How it applies to screens**
- **Feed:** a centred column of job cards (company, title, serif title optional, meta label row with ATS · location · posted, fit-score pill, Save/Dismiss actions). Filters sit in the large pill search field and a chip row.
- **Application board:** columns by status, with cards in the same card style; a detail page holds the status timeline as check-rows.
- **Digest feel:** the post-sync summary in the UI resembles their "Daily job digest" card ("12 new matches today").
- Light mode only in v1.

## Build order

1. Data model, sync script and Greenhouse/Lever/Ashby clients with the loose filter, using the seed list.
2. Feed UI: filters, fit score, saved views, dismiss and block.
3. Application board: status history, contacts, notes, follow-ups.
4. Tailoring via `ClaudeCodeProvider`, plus the Apply flow.
5. launchd scheduling, macOS notifications, nightly backup.
6. Common Crawl discovery and the import of past resumes.

## Out of scope for v1

Cover letters; auto-submitting applications; LinkedIn/Indeed scraping; Workday scraping; email syncing; accounts and login; hosting; paid LLM APIs.

## Open items to verify during build

- Licenses of the seed datasets.
- Common Crawl CDX query volume and pagination for the four URL patterns.
- That `claude -p` running non-interactively picks up user skills and can write to the Resumes folder without permission prompts. This decides which tool permissions the headless run needs.
