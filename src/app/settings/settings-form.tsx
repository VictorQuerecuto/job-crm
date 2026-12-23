"use client";

import { Check } from "lucide-react";
import { type ReactNode, useActionState, useState } from "react";
import { PillButton } from "@/ui";

type SaveState = { status: "idle" | "saved" | "error"; savedAt?: number };

/**
 * A Settings form that confirms each save: the button reads "Saving…" while the action runs,
 * then a "Saved" note shows beside it until the next edit. A failed save shows an error instead.
 */
export function SettingsForm({
  action,
  submitLabel,
  children,
}: {
  action: (form: FormData) => Promise<void>;
  submitLabel: string;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState<SaveState, FormData>(async (_prev, form) => {
    try {
      await action(form);
      return { status: "saved", savedAt: Date.now() };
    } catch {
      return { status: "error" };
    }
  }, { status: "idle" });
  const [editedAt, setEditedAt] = useState(0);
  const showResult = !pending && (state.savedAt ?? Infinity) > editedAt;

  return (
    <form action={formAction} className="stack" onInput={() => setEditedAt(Date.now())}>
      {children}
      <div className="row">
        <PillButton type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </PillButton>
        <span role="status" aria-live="polite">
          {showResult && state.status === "saved" && (
            <span className="form__saved">
              <Check size={14} strokeWidth={2} /> Saved
            </span>
          )}
          {!pending && state.status === "error" && <span className="form__error">Couldn’t save. Try again.</span>}
        </span>
      </div>
    </form>
  );
}
