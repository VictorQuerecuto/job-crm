import { BellRing, CalendarClock } from "lucide-react";
import type { FollowUp } from "@/core/notes-contacts";

/** "Follow up · Dec 21": highlighted once the day has come. Renders nothing when no follow-up is set. */
export function FollowUpPill({ followUpOn, followUpDue }: FollowUp) {
  if (!followUpOn) return null;
  const Icon = followUpDue ? BellRing : CalendarClock;
  return (
    <span className={followUpDue ? "follow-up-pill follow-up-pill--due" : "follow-up-pill"}>
      <Icon size={12} strokeWidth={1.75} />
      {followUpDue ? "Follow up due" : "Follow up"} · {formatDay(followUpOn)}
    </span>
  );
}

/** "2026-12-21" → "Dec 21", read as a calendar day (no time-zone shift). */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
