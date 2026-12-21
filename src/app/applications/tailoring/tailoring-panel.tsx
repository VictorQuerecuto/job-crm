import { FileText, Sparkles } from "lucide-react";
import type { ApplicationDetail } from "@/core/crm";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillButton } from "@/ui";
import { startTailoring } from "./actions";
import { CopyPromptButton, ResumesFolderWatcher, TailoringPoller } from "./watchers";

/** Resume section of the Application page: Tailor button, linked PDF, gaps and the manual bridge. */
export async function TailoringPanel({ application }: { application: ApplicationDetail }) {
  const { id, status, resumePdfPath, gaps, tailoringError } = application;
  const tailoring = status === "Tailoring";
  const bridgePrompt = tailoringError && status === "Saved" ? await getCrm().manualTailoringPrompt(id) : null;

  return (
    <Card as="section">
      <div className="row spread">
        <h2 className="section-title">Resume</h2>
        {status === "Saved" && (
          <form action={startTailoring}>
            <input type="hidden" name="applicationId" value={id} />
            <PillButton type="submit" variant={resumePdfPath ? "secondary" : "primary"}>
              <Sparkles size={14} strokeWidth={1.5} /> {resumePdfPath ? "Tailor again" : "Tailor"}
            </PillButton>
          </form>
        )}
      </div>

      {tailoring && (
        <p className="tailoring__notice">
          Tailoring with Claude Code in the background. This usually takes a few minutes.
          <TailoringPoller applicationId={id} />
        </p>
      )}

      {resumePdfPath ? (
        <div className="tailoring__resume">
          <FileText size={16} strokeWidth={1.5} />
          <span className="tailoring__path">{resumePdfPath.split("/").pop()}</span>
          <MetaLabel items={["PDF"]} />
        </div>
      ) : (
        !tailoring && !tailoringError && <p className="tailoring__empty">No tailored resume yet.</p>
      )}

      {gaps.length > 0 && (
        <div className="tailoring__gaps">
          <MetaLabel items={["Gaps", `${gaps.length}`]} />
          <ul>
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {bridgePrompt && (
        <div className="tailoring__bridge">
          <p className="form__error">Tailoring failed: {tailoringError}</p>
          <p className="tailoring__empty">
            Paste this prompt into Claude Code instead. The PDF is linked here as soon as it lands in the Resumes folder.
          </p>
          <div className="row">
            <CopyPromptButton prompt={bridgePrompt} />
            <MetaLabel items={["Watching Resumes folder"]} />
          </div>
          <ResumesFolderWatcher applicationId={id} />
        </div>
      )}
    </Card>
  );
}
