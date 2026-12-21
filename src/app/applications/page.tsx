import Link from "next/link";
import type { ApplicationSummary } from "@/core/crm";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillLink, StatusPill } from "@/ui";
import { FollowUpPill } from "./follow-up-pill";
import { StatusForm } from "./status-form";

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const columns = await getCrm().listBoard();
  const total = columns.reduce((n, c) => n + c.applications.length, 0);
  return (
    <main className="page page--wide">
      <header className="page-header">
        <div className="row spread">
          <MetaLabel items={["Applications", `${total} total`]} />
          <PillLink href="/">Feed</PillLink>
        </div>
        <h1 className="page-title">Board</h1>
        <p className="page-subtitle">Every Job you’ve saved, by where it stands.</p>
      </header>

      <div className="board">
        {columns.map((column) => (
          <section key={column.status} className="board__column" aria-label={column.status}>
            <div className="board__column-header">
              <span className="board__column-title">{column.status}</span>
              <MetaLabel items={[String(column.applications.length)]} />
            </div>
            {column.applications.length === 0 ? (
              <div className="board__empty">Nothing here</div>
            ) : (
              column.applications.map((a) => <ApplicationCard key={a.id} application={a} />)
            )}
          </section>
        ))}
      </div>
    </main>
  );
}

function ApplicationCard({ application: a }: { application: ApplicationSummary }) {
  return (
    <div className={a.followUpDue ? "application-card--due" : undefined}>
      <Card as="article">
        <div className="row spread">
          <span className="job-card__company">{a.company}</span>
          {a.jobState === "closed" && <StatusPill>Job closed</StatusPill>}
        </div>
        <h3 className="application-card__title">
          <Link href={`/applications/${a.id}`}>{a.title}</Link>
        </h3>
        <MetaLabel items={[a.location]} />
        {a.followUpOn && (
          <div className="application-card__follow-up">
            <FollowUpPill followUpOn={a.followUpOn} followUpDue={a.followUpDue} />
          </div>
        )}
        <div className="application-card__actions">
          <StatusForm applicationId={a.id} status={a.status} />
        </div>
      </Card>
    </div>
  );
}
