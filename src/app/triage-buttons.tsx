import { Ban, X } from "lucide-react";
import type { FeedJob } from "@/core/crm";
import { PillButton } from "@/ui";
import { blockCompanyAction, dismissJobAction } from "./triage-actions";

/** Dismiss / Block company actions for a Feed card. */
export function TriageButtons({ job }: { job: Pick<FeedJob, "id" | "companyId" | "company"> }) {
  return (
    <div className="triage-actions">
      <form action={dismissJobAction}>
        <input type="hidden" name="jobId" value={job.id} />
        <PillButton type="submit" variant="secondary" title="Hide this job for good">
          <X size={14} strokeWidth={1.5} /> Dismiss
        </PillButton>
      </form>
      <form action={blockCompanyAction}>
        <input type="hidden" name="companyId" value={job.companyId} />
        <PillButton type="submit" variant="secondary" title={`Hide all ${job.company} jobs and stop polling its board`}>
          <Ban size={14} strokeWidth={1.5} /> Block company
        </PillButton>
      </form>
    </div>
  );
}
