"use client";

import { Check } from "lucide-react";
import { useActionState } from "react";
import { Card, MetaLabel, PillButton, PillInput } from "@/ui";
import { addCompany, type AddCompanyState } from "./actions";

export function AddCompanyForm() {
  const [state, action, pending] = useActionState<AddCompanyState, FormData>(addCompany, {});
  return (
    <div className="stack">
      <form action={action}>
        <PillInput
          name="url"
          type="text"
          required
          placeholder="https://jobs.lever.co/acme or a company careers page"
          aria-label="Careers URL"
          action={
            <PillButton type="submit" disabled={pending}>
              {pending ? "Checking…" : "Add company"}
            </PillButton>
          }
        />
      </form>
      {state.error && <p className="form__error">{state.error}</p>}
      {state.added && (
        <Card muted>
          <div className="row">
            <Check size={16} strokeWidth={1.5} style={{ color: "var(--success)", flexShrink: 0 }} />
            <div>
              <MetaLabel items={[state.added.ats, state.added.slug]} />
              <div>
                {state.added.created
                  ? `${state.added.name} added. Its jobs appear after the next sync.`
                  : `${state.added.name} is already on your list.`}
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
