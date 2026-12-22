import { Ban, X } from "lucide-react";
import type { FeedJob } from "@/core/crm";
import { PillButton } from "@/ui";
import { blockCompanyAction, dismissJobAction } from "./triage-actions";

/**
 * Dismiss / Block company actions for a Feed card or a job page. A Feed card stays on its Feed page;
 * a job page passes `returnToFeed`, so it goes back to the Feed once the Job is hidden.
 */
export function TriageButtons({
  job,
  returnToFeed = false,
}: {
  job: Pick<FeedJob, "id" | "companyId" | "company">;
  returnToFeed?: boolean;
}) {
  const returnTo = returnToFeed && <input type="hidden" name="returnTo" value="feed" />;
  return (
    <div className="triage-actions">
      <form action={dismissJobAction}>
        <input type="hidden" name="jobId" value={job.id} />
        {returnTo}
        <PillButton type="submit" variant="secondary" title="Hide this job for good">
          <X size={14} strokeWidth={1.5} /> Dismiss
        </PillButton>
      </form>
      <form action={blockCompanyAction}>
        <input type="hidden" name="companyId" value={job.companyId} />
        {returnTo}
        <PillButton type="submit" variant="secondary" title={`Hide all ${job.company} jobs and stop polling its board`}>
          <Ban size={14} strokeWidth={1.5} /> Block company
        </PillButton>
      </form>
    </div>
  );
}
