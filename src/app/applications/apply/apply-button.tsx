"use client";

import { Check, Send, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { PillButton } from "@/ui";
import { confirmSubmitted, openApplication } from "./actions";

/**
 * Apply flow: opens the posting and reveals the PDF, then asks "Did you submit?".
 * ✅ marks the Application Applied; ❌ just closes the question.
 */
export function ApplyButton({ applicationId, hasResume }: { applicationId: number; hasResume: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!asking) {
    return (
      <PillButton
        type="button"
        variant={hasResume ? "primary" : "secondary"}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await openApplication(applicationId);
            setAsking(true);
          })
        }
      >
        <Send size={14} strokeWidth={1.5} /> Apply
      </PillButton>
    );
  }

  return (
    <div className="row apply__confirm" role="group" aria-label="Did you submit?">
      <span className="apply__question">Did you submit?</span>
      <PillButton
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await confirmSubmitted(applicationId);
            setAsking(false);
            router.refresh();
          })
        }
      >
        <Check size={14} strokeWidth={2} /> Yes, applied
      </PillButton>
      <PillButton type="button" variant="secondary" disabled={pending} onClick={() => setAsking(false)}>
        <X size={14} strokeWidth={1.5} /> Not yet
      </PillButton>
    </div>
  );
}
