import { Bookmark } from "lucide-react";
import { PillButton } from "@/ui";
import { saveJob } from "./actions";

/** Feed card action: saves the Job as an Application in Saved, staying on this Feed page. */
export function SaveJobButton({ jobId }: { jobId: number }) {
  return (
    <form action={saveJob}>
      <input type="hidden" name="jobId" value={jobId} />
      <PillButton type="submit">
        <Bookmark size={14} strokeWidth={1.5} /> Save
      </PillButton>
    </form>
  );
}
