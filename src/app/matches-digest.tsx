import { Check } from "lucide-react";
import { getCrm } from "@/server/crm";
import { Card, MetaLabel, PillLink } from "@/ui";

/** "N new matches today": new Jobs since midnight at or above the notification fit threshold. */
export async function MatchesDigest() {
  const digest = await getCrm().getMatchesDigest();
  return (
    <Card>
      <div className="row spread">
        <div>
          <MetaLabel items={["Daily digest", "Sync 7:00 AM · 1:00 PM", `Fit ≥ ${digest.threshold}`]} />
          <div className="digest__count">
            {digest.count} new {digest.count === 1 ? "match" : "matches"} today
          </div>
        </div>
        {digest.count > 0 && (
          <PillLink href={digest.href}>
            <Check size={14} strokeWidth={1.5} /> Show matches
          </PillLink>
        )}
      </div>
    </Card>
  );
}
