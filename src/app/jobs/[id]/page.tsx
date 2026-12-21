import { ArrowLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sanitizeDescription } from "@/core/sanitize-html";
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
        <div className="row spread">
          <MetaLabel
            items={[
              `First seen ${formatDate(job.firstSeenAt)}`,
              closed ? `Last listed ${formatDate(job.lastSeenAt)}` : `Last seen ${formatDate(job.lastSeenAt)}`,
            ]}
          />
          {!closed && job.url && (
            <PillLink href={job.url}>
              View posting <ArrowUpRight size={14} strokeWidth={1.5} />
            </PillLink>
          )}
        </div>
      </header>

      <Card as="article">
        {closed && (
          <p className="job-detail__notice">
            This posting has been taken down. The description below was saved when it was last listed.
          </p>
        )}
        <div className="job-detail__description" dangerouslySetInnerHTML={{ __html: sanitizeDescription(job.description) }} />
      </Card>
    </main>
  );
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
