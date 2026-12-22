import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillButton, PillLink } from "@/ui";
import { saveStaffingAgencyBlocklistAction } from "../triage-actions";
import { saveNotificationSettingsAction } from "../schedule-actions";
import { saveFitSettings, saveLooseFilterConfig } from "./actions";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const crm = getCrm();
  const agencies = await crm.getStaffingAgencyBlocklist();
  const fit = await crm.getFitSettings();
  const notifications = await crm.getNotificationSettings();
  const looseFilter = await crm.getLooseFilterConfig();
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
              <span className="field__label">Extra keywords · one per line</span>
              <textarea name="keywords" rows={8} defaultValue={fit.keywords.join("\n")} placeholder={"REST\nJenkins\nFintech"} />
            </label>
            <div className="row">
              <PillButton type="submit">Save and rescore</PillButton>
            </div>
          </form>
        </Card>
        <Card as="section">
          <form action={saveNotificationSettingsAction} className="stack">
            <div>
              <h2>Notifications</h2>
              <p className="page-subtitle">
                After each scheduled sync (7:00 AM and 1:00 PM), one macOS notification reports new jobs at or above
                this fit score. Nothing is sent when none clear it.
              </p>
            </div>
            <label className="field">
              <span className="field__label">Fit threshold · 0–100</span>
              <input name="fitThreshold" type="number" min={0} max={100} step={1} required defaultValue={notifications.fitThreshold} />
            </label>
            <div className="row">
              <PillButton type="submit">Save threshold</PillButton>
            </div>
          </form>
        </Card>
        <Card as="section">
          <form action={saveLooseFilterConfig} className="stack">
            <div>
              <h2>Loose filter</h2>
              <p className="page-subtitle">
                Decides which fetched jobs sync stores at all. A title must contain one of the include words and none of
                the exclude words (whole words, any case). Locations must be in the US: state names and codes, major US
                cities and &ldquo;United States&rdquo; count; add other places below. Changes apply from the next sync.
              </p>
            </div>
            <label className="field">
              <span className="field__label">Title must include · one per line</span>
              <textarea name="titleInclude" rows={8} defaultValue={looseFilter.titleInclude.join("\n")} />
            </label>
            <label className="field">
              <span className="field__label">Title must not include · one per line</span>
              <textarea name="titleExclude" rows={4} defaultValue={looseFilter.titleExclude.join("\n")} />
            </label>
            <label className="field">
              <span className="field__label">Extra US locations · one per line</span>
              <textarea name="extraLocations" rows={3} defaultValue={looseFilter.extraLocations.join("\n")} placeholder="San Juan" />
            </label>
            <div className="row">
              <PillButton type="submit">Save loose filter</PillButton>
            </div>
          </form>
        </Card>
        <Card as="section">
          <form action={saveStaffingAgencyBlocklistAction} className="stack">
            <div>
              <h2>Staffing-agency blocklist</h2>
              <p className="page-subtitle">
                One company name per line. Sync skips these boards. Matching ignores case. A list of well-known agencies
                ships by default.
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
