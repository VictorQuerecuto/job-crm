import { getCrm, DEFAULT_PROFILE_PATH } from "@/server/crm";
import { Card, MetaLabel, PillButton } from "@/ui";
import { saveFitSettings } from "./actions";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const fit = await getCrm().getFitSettings();
  return (
    <main className="page">
      <header className="page-header">
        <MetaLabel items={["Settings"]} />
        <h1 className="page-title">Settings</h1>
      </header>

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
            <MetaLabel items={["Master profile file"]} />
            <input name="profilePath" defaultValue={fit.profilePath ?? ""} placeholder={DEFAULT_PROFILE_PATH} />
          </label>
          <label className="field">
            <MetaLabel items={["Extra keywords", "one per line"]} />
            <textarea name="keywords" rows={8} defaultValue={fit.keywords.join("\n")} placeholder={"REST\nJenkins\nFintech"} />
          </label>
          <div className="row">
            <PillButton type="submit">Save and rescore</PillButton>
          </div>
        </form>
      </Card>
    </main>
  );
}
