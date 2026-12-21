import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillButton, PillLink } from "@/ui";
import { saveStaffingAgencyBlocklistAction } from "../triage-actions";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const agencies = await getCrm().getStaffingAgencyBlocklist();
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Settings"]} />
        <h1 className="page-title">Settings</h1>
      </header>

      <div className="stack">
        <Card as="section">
          <form action={saveStaffingAgencyBlocklistAction} className="stack">
            <div>
              <h2>Staffing-agency blocklist</h2>
              <p className="page-subtitle">
                One company name per line. Sync skips these boards. Matching ignores case.
              </p>
            </div>
            <textarea
              name="agencies"
              className="textarea"
              rows={8}
              defaultValue={agencies.join("\n")}
              aria-label="Staffing-agency blocklist"
            />
            <div className="row">
              <PillButton type="submit">Save blocklist</PillButton>
              <PillLink href="/">Back to Feed</PillLink>
            </div>
          </form>
        </Card>
      </div>
    </main>
  );
}
