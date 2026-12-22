import { ArrowLeft, ArrowUpRight, BookmarkCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SaveJobButton } from "../../applications/save-job-button";
import { TriageButtons } from "../../triage-buttons";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillLink, StatusPill } from "@/ui";

export const dynamic = "force-dynamic";

/** One Job with its full description as saved at sync time; still readable after the posting is taken down. */
export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const job = Number.isInteger(id) ? await getCrm().getJob(id) : null;
  if (!job) notFound();
  const closed = job.state === "closed";

  return (
    <main className="page">
      <Link href="/" className="back-link">
        <ArrowLeft size={14} strokeWidth={1.5} /> Feed
      </Link>

      <header className="page-header">
        <MetaLabel items={[job.ats, job.location, job.postedAt && `Posted ${formatDate(job.postedAt)}`]} />
        <div className="row">
          <span className="job-card__company">{job.company}</span>
          {closed && <StatusPill>Closed</StatusPill>}
          {job.remote && <StatusPill tone="info">Remote</StatusPill>}
        </div>
        <h1 className="page-title">{job.title}</h1>
        <MetaLabel
          items={[
            `First seen ${formatDate(job.firstSeenAt)}`,
            closed ? `Last listed ${formatDate(job.lastSeenAt)}` : `Last seen ${formatDate(job.lastSeenAt)}`,
          ]}
        />
        <div className="row job-detail__actions">
          {!closed && !job.application && <TriageButtons job={job} returnToFeed />}
          {!closed && job.url && (
            <PillLink href={job.url}>
              View posting <ArrowUpRight size={14} strokeWidth={1.5} />
            </PillLink>
          )}
          {job.application ? (
            <PillLink href={`/applications/${job.application.id}`}>
              <BookmarkCheck size={14} strokeWidth={1.5} />{" "}
              {job.application.status === "Saved" ? "Saved" : `Saved · ${job.application.status}`}
            </PillLink>
          ) : (
            !closed && <SaveJobButton jobId={job.id} />
          )}
        </div>
      </header>

      <Card as="article">
        {closed && (
          <p className="job-detail__notice">
            This posting has been taken down. The description below was saved when it was last listed.
          </p>
        )}
        <div className="job-detail__description" dangerouslySetInnerHTML={{ __html: job.description }} />
      </Card>
    </main>
  );
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
