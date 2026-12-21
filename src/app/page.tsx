import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import type { FeedJob } from "@/core/crm";
import { getCrm } from "@/server/crm";
import { SaveJobButton } from "./applications/save-job-button";
import { Card, MetaLabel, PillLink, StatusPill } from "@/ui";
import { FitPill } from "@/ui/fit-pill";
import { TriageButtons } from "./triage-buttons";

export const dynamic = "force-dynamic";

/** Until Feed filters land (issue #5), show only the best-fitting jobs. */
const FEED_PAGE_SIZE = 100;

export default async function FeedPage() {
  const crm = getCrm();
  await crm.refreshFitScores();
  const jobs = await crm.listFeed();
  const shown = jobs.slice(0, FEED_PAGE_SIZE);
  return (
    <main className="page">
      <header className="page-header">
        <div className="row spread">
          <MetaLabel items={["Feed"]} />
          <div className="row">
            <PillLink href="/applications">Board</PillLink>
            <PillLink href="/profile">Profile</PillLink>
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

      <div className="stack">
        <Card muted>
          <div className="row spread">
            <div>
              <MetaLabel items={["Feed digest"]} />
              <div className="digest__count">
                {jobs.length} open {jobs.length === 1 ? "job" : "jobs"}
              </div>
            </div>
            {jobs.length > shown.length && <MetaLabel items={[`Showing top ${shown.length} by fit`]} />}
          </div>
        </Card>

        {jobs.length === 0 ? (
          <Card>
            <h2>No jobs yet</h2>
            <p className="page-subtitle">
              Run <code>npm run seed</code> and then <code>npm run sync</code> to fill the feed.
            </p>
          </Card>
        ) : (
          shown.map((job) => <JobCard key={job.id} job={job} />)
        )}
      </div>
    </main>
  );
}

function JobCard({ job }: { job: FeedJob }) {
  return (
    <Card as="article">
      <div className="row spread">
        <span className="job-card__company">{job.company}</span>
        <div className="row">
          {job.remote && <StatusPill tone="info">Remote</StatusPill>}
          <FitPill score={job.fitScore} />
        </div>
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
