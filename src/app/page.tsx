import { ArrowUpRight, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import type { FeedJob, SavedView } from "@/core/crm";
import {
  FEED_LOCATION_LABELS,
  FEED_LOCATIONS,
  type FeedFilters,
  type FeedLocation,
  type FeedQuery,
  feedFiltersFromQuery,
  feedFiltersToQuery,
} from "@/core/feed-filters";
import { getCrm } from "@/server/crm";
import { SaveJobButton } from "./applications/save-job-button";
import { Card, Chip, MetaLabel, PillButton, PillInput, PillLink, StatusPill } from "@/ui";
import { deleteViewAction, saveViewAction } from "./actions";
import { FitPill } from "@/ui/fit-pill";
import { TriageButtons } from "./triage-buttons";
import { MatchesDigest } from "./matches-digest";
import { RefreshButton } from "./refresh-button";

export const dynamic = "force-dynamic";

const DAY_OPTIONS = [1, 7, 30];

export default async function FeedPage({ searchParams }: { searchParams: Promise<FeedQuery> }) {
  const query = await searchParams;
  const crm = getCrm();
  const views = await crm.listViews();
  const selectedView = query.view ? await crm.getView(Number(query.view)) : null;
  const filters = selectedView?.filters ?? feedFiltersFromQuery(query);

  await crm.refreshFitScores();
  const jobs = await crm.listFeed(filters);
  // "New" markers are computed against the previous visit, then cleared by this one.
  await crm.recordFeedVisit();
  const newCount = jobs.filter((j) => j.isNew).length;

  return (
    <main className="page">
      <header className="page-header">
        <div className="row spread">
          <MetaLabel items={["Feed"]} />
          <div className="row">
            <RefreshButton />
            <PillLink href="/applications">Board</PillLink>
            <PillLink href="/profile">Profile</PillLink>
            <PillLink href="/companies/new">
              <Plus size={14} strokeWidth={1.5} /> Add company
            </PillLink>
            <PillLink href="/jobs/new">
              <Plus size={14} strokeWidth={1.5} /> Add job
            </PillLink>
          </div>
        </div>
        <h1 className="page-title">Open roles</h1>
        <p className="page-subtitle">
          Engineering jobs from the boards you follow, best fit first. Fit comes from your{" "}
          <Link href="/profile">master profile</Link> and <Link href="/settings">keywords</Link>.
        </p>
        <PillLink href="/settings">Settings</PillLink>
      </header>

      <FeedFilterBar filters={filters} views={views} selectedViewId={selectedView?.id} />

      <div className="stack">
        <MatchesDigest />
        <Card muted>
          <div className="row spread">
            <div>
              <MetaLabel
                items={[
                  selectedView ? selectedView.name : "Feed digest",
                  filters.minFit != null && `Fit ≥ ${filters.minFit}`,
                  filters.firstSeenSince && "New matches",
                ]}
              />
              <div className="digest__count">
                {jobs.length} open {jobs.length === 1 ? "job" : "jobs"}
              </div>
            </div>
            {newCount > 0 && <StatusPill tone="success">{newCount} new since last visit</StatusPill>}
          </div>
        </Card>

        {jobs.length === 0 ? (
          <Card>
            <h2>No jobs match</h2>
            <p className="page-subtitle">
              Loosen the filters, or run <code>npm run seed</code> and then <code>npm run sync</code> to fill the feed.
            </p>
          </Card>
        ) : (
          jobs.map((job) => <JobCard key={job.id} job={job} />)
        )}
      </div>
    </main>
  );
}

function FeedFilterBar({
  filters,
  views,
  selectedViewId,
}: {
  filters: FeedFilters;
  views: SavedView[];
  selectedViewId?: number;
}) {
  const hrefWith = (next: FeedFilters) => {
    const qs = feedFiltersToQuery(next);
    return qs ? `/?${qs}` : "/";
  };
  const toggleLocation = (loc: FeedLocation): FeedFilters => {
    const current = filters.locations ?? [];
    const locations = current.includes(loc) ? current.filter((l) => l !== loc) : [...current, loc];
    return { ...filters, locations };
  };
  const currentQuery = feedFiltersToQuery(filters);

  return (
    <section className="feed-filters" aria-label="Feed filters">
      <form action="/" method="get" className="stack">
        {(filters.locations ?? []).map((l) => (
          <input key={l} type="hidden" name="loc" value={l} />
        ))}
        {filters.postedWithinDays && <input type="hidden" name="days" value={filters.postedWithinDays} />}
        <PillInput
          name="q"
          placeholder="Title keywords, comma-separated (backend, platform)"
          defaultValue={filters.include?.join(", ") ?? ""}
          aria-label="Title keywords to include"
          action={
            <PillButton type="submit">
              <Search size={14} strokeWidth={1.5} /> Filter
            </PillButton>
          }
        />
        <input
          className="text-field"
          name="not"
          placeholder="Exclude title keywords (senior, staff)"
          defaultValue={filters.exclude?.join(", ") ?? ""}
          aria-label="Title keywords to exclude"
        />
      </form>

      <div className="chip-row">
        <MetaLabel items={["Location"]} />
        {FEED_LOCATIONS.map((loc) => (
          <Chip key={loc} href={hrefWith(toggleLocation(loc))} active={filters.locations?.includes(loc)}>
            {FEED_LOCATION_LABELS[loc]}
          </Chip>
        ))}
        <MetaLabel items={["Posted"]} />
        <Chip href={hrefWith({ ...filters, postedWithinDays: undefined })} active={!filters.postedWithinDays}>
          Any time
        </Chip>
        {DAY_OPTIONS.map((d) => (
          <Chip key={d} href={hrefWith({ ...filters, postedWithinDays: d })} active={filters.postedWithinDays === d}>
            {d === 1 ? "24 hours" : `${d} days`}
          </Chip>
        ))}
      </div>

      <div className="chip-row">
        <MetaLabel items={["Saved views"]} />
        {views.length === 0 && <span className="page-subtitle">None yet</span>}
        {views.map((view) => (
          <span key={view.id} className="saved-view">
            <Chip href={`/?view=${view.id}`} active={view.id === selectedViewId}>
              {view.name}
            </Chip>
            <form action={deleteViewAction}>
              <input type="hidden" name="id" value={view.id} />
              <button type="submit" className="icon-button" aria-label={`Delete view ${view.name}`}>
                <X size={14} strokeWidth={1.5} />
              </button>
            </form>
          </span>
        ))}
        <form action={saveViewAction} className="row" style={{ marginLeft: "auto" }}>
          <input type="hidden" name="query" value={currentQuery} />
          <input className="text-field" name="name" placeholder="Name this view" aria-label="View name" required />
          <PillButton type="submit" variant="secondary">
            Save view
          </PillButton>
        </form>
      </div>
    </section>
  );
}

function JobCard({ job }: { job: FeedJob }) {
  return (
    <Card as="article">
      <div className="row spread">
        <span className="job-card__company">{job.company}</span>
        <span className="row">
          {job.isNew && <StatusPill tone="success">New</StatusPill>}
          {job.remote && <StatusPill tone="info">Remote</StatusPill>}
          <FitPill score={job.fitScore} />
        </span>
      </div>
      <h3 className="job-card__title">
        <Link href={`/jobs/${job.id}`}>{job.title}</Link>
      </h3>
      <div className="row spread">
        <MetaLabel items={[job.ats, job.location, job.postedAt && `Posted ${relativeDays(job.postedAt)}`]} />
        <div className="row">
          <TriageButtons job={job} />
          <PillLink href={job.url}>
            View posting <ArrowUpRight size={14} strokeWidth={1.5} />
          </PillLink>
          <SaveJobButton jobId={job.id} />
        </div>
      </div>
    </Card>
  );
}

function relativeDays(date: Date): string {
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  return `${days}d ago`;
}
