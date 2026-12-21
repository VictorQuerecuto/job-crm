"use client";

import { RefreshCw } from "lucide-react";
import { useFormStatus } from "react-dom";
import { PillButton } from "@/ui";
import { refreshFeedAction } from "./schedule-actions";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <PillButton type="submit" variant="secondary" disabled={pending} title="Sync every board now">
      <RefreshCw size={14} strokeWidth={1.5} /> {pending ? "Refreshing…" : "Refresh"}
    </PillButton>
  );
}

/** Runs a sync from the Feed. */
export function RefreshButton() {
  return (
    <form action={refreshFeedAction}>
      <Submit />
    </form>
  );
}
