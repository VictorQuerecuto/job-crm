"use client";

import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PillButton } from "@/ui";
import { checkResumesFolder, tailoringStatus } from "./actions";

/** Refreshes the page once the background tailoring run has finished. */
export function TailoringPoller({ applicationId, intervalMs = 3000 }: { applicationId: number; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(async () => {
      if ((await tailoringStatus(applicationId)) !== "Tailoring") {
        clearInterval(timer);
        router.refresh();
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [applicationId, intervalMs, router]);
  return null;
}

/** Manual bridge: watches the Resumes folder and refreshes once a matching PDF is linked. */
export function ResumesFolderWatcher({ applicationId, intervalMs = 5000 }: { applicationId: number; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(async () => {
      if (await checkResumesFolder(applicationId)) {
        clearInterval(timer);
        router.refresh();
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [applicationId, intervalMs, router]);
  return null;
}

export function CopyPromptButton({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <PillButton
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(prompt);
        setCopied(true);
      }}
    >
      {copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.5} />}
      {copied ? "Prompt copied" : "Copy prompt"}
    </PillButton>
  );
}
