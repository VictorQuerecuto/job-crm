import { getCrm } from "@/server/crm";
import { ArrowLeft } from "lucide-react";
import { Card, MetaLabel, PillLink } from "@/ui";
import { saveStaffingAgencyBlocklistAction } from "../triage-actions";
import { saveNotificationSettingsAction } from "../schedule-actions";
import { saveFitSettings, saveLooseFilterConfig } from "./actions";
import { SettingsForm } from "./settings-form";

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
        <div className="row spread">
          <MetaLabel items={["Settings"]} />
          <PillLink href="/">
            <ArrowLeft size={14} strokeWidth={1.5} /> Back to Feed
          </PillLink>
        </div>
        <h1 className="page-title">Settings</h1>
      </header>

      <div className="stack">
        <Card as="section">
          <SettingsForm action={saveFitSettings} submitLabel="Save and rescore">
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
          </SettingsForm>
        </Card>
        <Card as="section">
          <SettingsForm action={saveNotificationSettingsAction} submitLabel="Save threshold">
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
          </SettingsForm>
        </Card>
        <Card as="section">
          <SettingsForm action={saveLooseFilterConfig} submitLabel="Save loose filter">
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
          </SettingsForm>
        </Card>
        <Card as="section">
          <SettingsForm action={saveStaffingAgencyBlocklistAction} submitLabel="Save blocklist">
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
          </SettingsForm>
        </Card>
      </div>
    </main>
  );
}
