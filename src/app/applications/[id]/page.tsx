import { ArrowUpRight, Check } from "lucide-react";
import { notFound } from "next/navigation";
import { isTerminal } from "@/core/status";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillLink, StatusPill } from "@/ui";
import { StatusForm } from "../status-form";
import { TailoringPanel } from "../tailoring/tailoring-panel";

export const dynamic = "force-dynamic";

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const application = await getCrm().getApplication(Number(id));
  if (!application) notFound();
  const { status } = application;
  return (
    <main className="page">
      <header className="page-header">
        <div className="row spread">
          <MetaLabel items={["Application", application.company]} />
          <PillLink href="/applications">Board</PillLink>
        </div>
        <h1 className="page-title">{application.title}</h1>
        <div className="row application-header__meta">
          <StatusPill tone={status === "Accepted" ? "success" : isTerminal(status) ? "neutral" : "info"}>{status}</StatusPill>
          {application.jobState === "closed" && <StatusPill>Job closed</StatusPill>}
          <MetaLabel items={[application.location]} />
        </div>
      </header>

      <div className="stack">
        <Card>
          <div className="row spread">
            <StatusForm applicationId={application.id} status={status} />
            <PillLink href={application.url}>
              View posting <ArrowUpRight size={14} strokeWidth={1.5} />
            </PillLink>
          </div>
        </Card>

        <TailoringPanel application={application} />

        <Card as="section">
          <h2 className="section-title">Status history</h2>
          <ol className="timeline">
            {application.history.map((entry, i) => (
              <li key={i} className="timeline__row">
                <span className="timeline__check">
                  <Check size={14} strokeWidth={2} />
                </span>
                <span className="timeline__label">{entry.from ? `${entry.from} → ${entry.to}` : `Saved`}</span>
                <MetaLabel items={[formatTimestamp(entry.at)]} />
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </main>
  );
}

function formatTimestamp(date: Date): string {
  return date.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
