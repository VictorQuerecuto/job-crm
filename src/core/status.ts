/**
 * The Application status machine (docs/DESIGN.md, "Application statuses").
 *
 * - Forward flow: Saved → Tailoring → Applied → Recruiter Screen → Interviewing → Offer → Accepted.
 *   Skipping forward is allowed.
 * - The only backward move is Tailoring → Saved.
 * - Rejected, Withdrawn and Ghosted can be reached from any non-terminal status.
 * - Accepted, Rejected, Withdrawn and Ghosted are terminal.
 */

export const FORWARD_FLOW = [
  "Saved",
  "Tailoring",
  "Applied",
  "Recruiter Screen",
  "Interviewing",
  "Offer",
  "Accepted",
] as const;

export const EXITS = ["Rejected", "Withdrawn", "Ghosted"] as const;

/** Every status, in board column order. */
export const APPLICATION_STATUSES = [...FORWARD_FLOW, ...EXITS] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

const TERMINAL: readonly ApplicationStatus[] = ["Accepted", ...EXITS];

export function isApplicationStatus(value: string): value is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(value);
}

export function isTerminal(status: ApplicationStatus): boolean {
  return TERMINAL.includes(status);
}

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  if (from === to || isTerminal(from)) return false;
  if ((EXITS as readonly string[]).includes(to)) return true;
  if (from === "Tailoring" && to === "Saved") return true;
  const fromIndex = FORWARD_FLOW.indexOf(from as (typeof FORWARD_FLOW)[number]);
  const toIndex = FORWARD_FLOW.indexOf(to as (typeof FORWARD_FLOW)[number]);
  return toIndex > fromIndex;
}

/** The statuses `from` may move to, in board column order. */
export function allowedTransitions(from: ApplicationStatus): ApplicationStatus[] {
  return APPLICATION_STATUSES.filter((to) => canTransition(from, to));
}

/**
 * Moves a user may make with the status form: any the machine allows except
 * into Tailoring, which only the Tailor action enters (it runs the provider).
 */
export function canChangeStatus(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return to !== "Tailoring" && canTransition(from, to);
}

/** The statuses the status form offers from `from`, in board column order. */
export function statusFormOptions(from: ApplicationStatus): ApplicationStatus[] {
  return APPLICATION_STATUSES.filter((to) => canChangeStatus(from, to));
}
