import { join } from "node:path";
import type { ApplicationDetail, Applications, ApplicationSummary } from "./applications";
import type { CoreContext } from "./context";
import type { TailoringResult } from "./ports";
import { buildTailoringPrompt, isResumeFileFor } from "./tailoring";

export interface TailoringStarted {
  /** The Application, now in Tailoring. */
  application: ApplicationSummary;
  /** Settles once the provider has finished and the Application is back in Saved. Never rejects. */
  finished: Promise<ApplicationDetail>;
}

export interface ResumeLinkResult {
  /** Path of the PDF that was linked, or null if no new matching PDF was found. */
  linked: string | null;
  application: ApplicationDetail;
}

/** Tailor (provider run or manual bridge), then Apply and confirm. */
export function createTailorAndApply(
  { ports }: CoreContext,
  { applications, resumesDir }: { applications: Applications; resumesDir: string },
) {
  const { requireApplication, transition, update, tailoringRequest, getApplication } = applications;

  async function finishTailoring(applicationId: number, run: Promise<TailoringResult>): Promise<ApplicationDetail> {
    let result: TailoringResult;
    try {
      result = await run;
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    const outcome = result.ok
      ? { resumePdfPath: result.pdfPath, tailoringGaps: JSON.stringify(result.gaps), tailoringError: null }
      : { tailoringError: result.error || "Tailoring failed" };
    if (requireApplication(applicationId).status === "Tailoring") {
      transition(applicationId, "Saved", outcome);
    } else {
      // The user moved it on while the provider ran; keep their status, still record the outcome.
      update(applicationId, outcome);
    }
    return (await getApplication(applicationId))!;
  }

  return {
    /**
     * Tailor: moves a Saved Application to Tailoring and runs the TailoringProvider
     * in the background on the stored job description. Success links the PDF and
     * gaps; failure records the error (offering the manual bridge). Either way the
     * Application returns to Saved, so tailoring can be re-run.
     * Throws InvalidTransitionError unless the Application is in Saved.
     */
    async startTailoring(applicationId: number): Promise<TailoringStarted> {
      const application = transition(applicationId, "Tailoring", { tailoringError: null }, (from) => from === "Saved");
      const run = Promise.resolve().then(() => ports.tailoring.tailor(tailoringRequest(applicationId)));
      return { application, finished: finishTailoring(applicationId, run) };
    },

    /** Manual bridge: the prompt to paste into Claude Code when a tailoring run fails. */
    async manualTailoringPrompt(applicationId: number): Promise<string> {
      requireApplication(applicationId);
      return buildTailoringPrompt(tailoringRequest(applicationId), { resumesDir });
    },

    /**
     * Manual bridge: looks in the Resumes folder for a PDF named for this
     * Application's Company that was written since tailoring last started (or
     * since the save), and links the newest one. Called repeatedly while the
     * bridge is open, so finding nothing is a normal outcome.
     */
    async linkResumeFromFolder(applicationId: number): Promise<ResumeLinkResult> {
      requireApplication(applicationId);
      const application = (await getApplication(applicationId))!;
      const since = [...application.history].reverse().find((h) => h.to === "Tailoring")?.at ?? application.history[0].at;
      let files: string[];
      try {
        files = await ports.fs.list(resumesDir);
      } catch {
        return { linked: null, application };
      }
      const candidates = await Promise.all(
        files
          .filter((f) => isResumeFileFor(f, application.company))
          .map(async (f) => {
            const path = join(resumesDir, f);
            return { path, modifiedAt: await ports.fs.modifiedAt(path) };
          }),
      );
      const newest = candidates
        .filter((c) => c.modifiedAt >= since)
        .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())[0];
      if (!newest) return { linked: null, application };
      update(applicationId, { resumePdfPath: newest.path, tailoringGaps: null, tailoringError: null });
      return { linked: newest.path, application: (await getApplication(applicationId))! };
    },

    /**
     * Apply, step 1: opens the posting in the browser (when there is one; imported
     * Applications have no URL) and shows the tailored PDF, if any, in Finder.
     * Changes nothing: the Application only becomes Applied once the user confirms
     * with confirmSubmitted().
     */
    async apply(applicationId: number): Promise<ApplicationDetail> {
      requireApplication(applicationId);
      const application = (await getApplication(applicationId))!;
      if (application.url.trim()) await ports.fs.openUrl(application.url);
      if (application.resumePdfPath) await ports.fs.reveal(application.resumePdfPath);
      return application;
    },

    /**
     * Apply, "Did you submit?" ✅: moves the Application to Applied, which sets
     * applied-at to the Clock time. (❌ needs no call: nothing changes.)
     * Throws InvalidTransitionError if the status machine forbids Applied.
     */
    async confirmSubmitted(applicationId: number): Promise<ApplicationDetail> {
      transition(applicationId, "Applied");
      return (await getApplication(applicationId))!;
    },
  };
}
