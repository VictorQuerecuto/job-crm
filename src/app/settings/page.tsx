import { DEFAULT_PROFILE_PATH, getCrm } from "@/server/crm";
import { Card, MetaLabel, PillButton, PillLink } from "@/ui";
import { saveStaffingAgencyBlocklistAction } from "../triage-actions";
import { saveFitSettings } from "./actions";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const crm = getCrm();
  const agencies = await crm.getStaffingAgencyBlocklist();
  const fit = await crm.getFitSettings();
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Settings"]} />
        <h1 className="page-title">Settings</h1>
      </header>

      <div className="stack">
        <Card as="section">
          <form action={saveFitSettings} className="stack">
            <div>
              <h2>Fit score</h2>
              <p className="page-subtitle">
                Jobs are scored 0–100 by keyword overlap with your master profile plus the keywords below. Saving
                recomputes every score.
              </p>
            </div>
            <label className="field">
              <span className="field__label">Master profile file</span>
              <input name="profilePath" defaultValue={fit.profilePath ?? ""} placeholder={DEFAULT_PROFILE_PATH} />
            </label>
            <label className="field">
              <span className="field__label">Extra keywords · one per line</span>
              <textarea name="keywords" rows={8} defaultValue={fit.keywords.join("\n")} placeholder={"REST\nJenkins\nFintech"} />
            </label>
            <div className="row">
              <PillButton type="submit">Save and rescore</PillButton>
            </div>
          </form>
        </Card>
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
