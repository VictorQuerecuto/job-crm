import { ArrowLeft, ArrowRight, ArrowUpRight, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { FeedJob, FeedPage as FeedPageData, SavedView } from "@/core/crm";
import {
  FEED_LOCATION_LABELS,
  FEED_LOCATIONS,
  type FeedFilters,
  type FeedLocation,
  type FeedQuery,
  feedFiltersToQuery,
  feedPageQuery,
} from "@/core/feed-filters";
import { getCrm } from "@/server/crm";
import { SaveJobButton } from "./applications/save-job-button";
import { Card, Chip, MetaLabel, PillButton, PillInput, PillLink, StatusPill } from "@/ui";
import { deleteViewAction, saveViewAction } from "./actions";
import { FitPill } from "@/ui/fit-pill";
import { TriageButtons } from "./triage-buttons";
import { RefreshButton } from "./refresh-button";

export const dynamic = "force-dynamic";

const DAY_OPTIONS = [1, 7, 30];

export default async function FeedPage({ searchParams }: { searchParams: Promise<FeedQuery> }) {
  const feed = await getCrm().openFeed(await searchParams);
  const { filters, view: selectedView, views, jobs, newCount, paging } = feed;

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
                {formatCount(paging.total)} open {paging.total === 1 ? "job" : "jobs"}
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
          <>
            <FeedPager feed={feed} />
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} />
            ))}
            <FeedPager feed={feed} />
          </>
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

/** "Showing 51–100 of 24,196" with Previous/Next links that keep the SavedView or filters. */
function FeedPager({ feed }: { feed: Pick<FeedPageData, "paging" | "view" | "filters"> }) {
  const { page, pageCount, from, to, total } = feed.paging;
  const href = (target: number) => {
    const qs = feedPageQuery(feed, target);
    return qs ? `/?${qs}` : "/";
  };
  return (
    <nav className="row spread" aria-label="Feed pages">
      <span className="page-subtitle">
        Showing {formatCount(from)}–{formatCount(to)} of {formatCount(total)}
      </span>
      <div className="row">
        <PagerLink href={page > 1 ? href(page - 1) : null} rel="prev">
          <ArrowLeft size={14} strokeWidth={1.5} /> Previous
        </PagerLink>
        <PagerLink href={page < pageCount ? href(page + 1) : null} rel="next">
          Next <ArrowRight size={14} strokeWidth={1.5} />
        </PagerLink>
      </div>
    </nav>
  );
}

/** A pager step: a pill link, or the same pill greyed out (not a link) when there is no page that way. */
function PagerLink({ href, rel, children }: { href: string | null; rel: "prev" | "next"; children: ReactNode }) {
  if (href) {
    return (
      <PillLink href={href} rel={rel}>
        {children}
      </PillLink>
    );
  }
  return (
    <span className="pill-button pill-button--secondary" aria-disabled="true">
      {children}
    </span>
  );
}

const formatCount = (n: number) => n.toLocaleString("en-US");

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
        <MetaLabel items={[job.ats, job.location, job.postedDaysAgo != null && `Posted ${relativeDays(job.postedDaysAgo)}`]} />
        <div className="row">
          <TriageButtons job={job} />
          {job.url && (
            <PillLink href={job.url}>
              View posting <ArrowUpRight size={14} strokeWidth={1.5} />
            </PillLink>
          )}
          <SaveJobButton jobId={job.id} />
        </div>
      </div>
    </Card>
  );
}

function relativeDays(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  return `${days}d ago`;
}
