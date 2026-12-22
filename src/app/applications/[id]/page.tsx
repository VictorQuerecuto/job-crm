import { ArrowUpRight, Check, MessageSquareText, X } from "lucide-react";
import { notFound } from "next/navigation";
import { canTransition, isTerminal } from "@/core/status";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillButton, PillLink, StatusPill } from "@/ui";
import { ApplyButton } from "../apply/apply-button";
import { addNote, createAndLinkContact, linkContact, setFollowUp, unlinkContact } from "../crm-actions";
import { FollowUpPill } from "../follow-up-pill";
import { StatusForm } from "../status-form";
import { TailoringPanel } from "../tailoring/tailoring-panel";

export const dynamic = "force-dynamic";

type TimelineEntry = { kind: "status"; label: string; at: Date } | { kind: "note"; body: string; at: Date };

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const crm = getCrm();
  const application = await crm.getApplication(Number(id));
  if (!application) notFound();
  const allContacts = await crm.listContacts();
  const { status } = application;
  const linkedIds = new Set(application.contacts.map((c) => c.id));
  const linkable = allContacts.filter((c) => !linkedIds.has(c.id));

  // Status changes and Notes share one timeline, oldest first (stable: status first on ties).
  const timeline: TimelineEntry[] = [
    ...application.history.map((e) => ({ kind: "status" as const, label: e.from ? `${e.from} → ${e.to}` : e.to, at: e.at })),
    ...application.notes.map((n) => ({ kind: "note" as const, body: n.body, at: n.at })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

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
          <FollowUpPill followUpOn={application.followUpOn} followUpDue={application.followUpDue} />
          <MetaLabel items={[application.location]} />
        </div>
      </header>

      <div className="stack">
        <Card>
          <div className="row spread">
            <StatusForm applicationId={application.id} status={status} />
            <div className="row">
              {canTransition(status, "Applied") && status !== "Tailoring" && (
                <ApplyButton applicationId={application.id} hasResume={application.resumePdfPath !== null} />
              )}
              {application.url && (
                <PillLink href={application.url}>
                  View posting <ArrowUpRight size={14} strokeWidth={1.5} />
                </PillLink>
              )}
            </div>
          </div>
        </Card>

        <TailoringPanel application={application} />

        <Card as="section">
          <h2 className="section-title">Follow-up</h2>
          <form action={setFollowUp} className="crm-form">
            <input type="hidden" name="applicationId" value={application.id} />
            <input type="date" name="followUpOn" aria-label="Follow-up date" defaultValue={application.followUpOn ?? ""} required />
            <PillButton type="submit" variant="secondary">
              Save
            </PillButton>
            {application.followUpOn && (
              <PillButton type="submit" variant="secondary" name="clear" value="1" formNoValidate>
                Clear
              </PillButton>
            )}
          </form>
        </Card>

        <Card as="section">
          <h2 className="section-title">Timeline</h2>
          <ol className="timeline">
            {timeline.map((entry, i) => (
              <li key={i} className="timeline__row">
                {entry.kind === "status" ? (
                  <>
                    <span className="timeline__check">
                      <Check size={14} strokeWidth={2} />
                    </span>
                    <span className="timeline__label">{entry.label}</span>
                  </>
                ) : (
                  <>
                    <span className="timeline__dot">
                      <MessageSquareText size={12} strokeWidth={1.75} />
                    </span>
                    <span className="timeline__note">{entry.body}</span>
                  </>
                )}
                <MetaLabel items={[formatTimestamp(entry.at)]} />
              </li>
            ))}
          </ol>
          <form action={addNote} className="crm-form">
            <input type="hidden" name="applicationId" value={application.id} />
            <textarea name="body" aria-label="Note" placeholder="Add a note…" required />
            <PillButton type="submit">Add note</PillButton>
          </form>
        </Card>

        <Card as="section">
          <h2 className="section-title">Contacts</h2>
          {application.contacts.length === 0 ? (
            <p className="muted-text">No contacts linked yet.</p>
          ) : (
            <ul className="contact-list">
              {application.contacts.map((c) => (
                <li key={c.id} className="contact-list__row">
                  <div>
                    <div className="contact-list__name">{c.name}</div>
                    <MetaLabel items={[c.role, c.company]} />
                    <div className="contact-list__links">
                      {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
                      {c.linkedin && (
                        <a href={c.linkedin} target="_blank" rel="noreferrer">
                          LinkedIn
                        </a>
                      )}
                    </div>
                  </div>
                  <form action={unlinkContact}>
                    <input type="hidden" name="applicationId" value={application.id} />
                    <input type="hidden" name="contactId" value={c.id} />
                    <PillButton type="submit" variant="secondary" aria-label={`Unlink ${c.name}`}>
                      <X size={14} strokeWidth={1.5} /> Unlink
                    </PillButton>
                  </form>
                </li>
              ))}
            </ul>
          )}

          {linkable.length > 0 && (
            <form action={linkContact} className="crm-form">
              <input type="hidden" name="applicationId" value={application.id} />
              <select name="contactId" aria-label="Existing contact">
                {linkable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company ? `${c.name} (${c.company})` : c.name}
                  </option>
                ))}
              </select>
              <PillButton type="submit" variant="secondary">
                Link
              </PillButton>
            </form>
          )}

          <form action={createAndLinkContact} className="crm-form">
            <input type="hidden" name="applicationId" value={application.id} />
            <input name="name" placeholder="Name" aria-label="Name" required />
            <input name="role" placeholder="Role" aria-label="Role" />
            <input name="company" placeholder="Company" aria-label="Company" defaultValue={application.company} />
            <input name="email" type="email" placeholder="Email" aria-label="Email" />
            <input name="linkedin" type="url" placeholder="LinkedIn URL" aria-label="LinkedIn URL" />
            <PillButton type="submit">Add contact</PillButton>
          </form>
        </Card>
      </div>
    </main>
  );
}

function formatTimestamp(date: Date): string {
  return date.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
