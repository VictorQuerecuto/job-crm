import { statusFormOptions, type ApplicationStatus } from "@/core/status";
import { PillButton } from "@/ui";
import { changeStatus } from "./actions";

/** Moves an Application to one of the statuses the status form may set from its current one (never Tailoring). */
export function StatusForm({ applicationId, status }: { applicationId: number; status: ApplicationStatus }) {
  const options = statusFormOptions(status);
  if (options.length === 0) return null;
  return (
    <form action={changeStatus} className="status-form">
      <input type="hidden" name="applicationId" value={applicationId} />
      <select name="status" aria-label="Move to status" defaultValue={options[0]}>
        {options.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <PillButton type="submit" variant="secondary">
        Move
      </PillButton>
    </form>
  );
}
