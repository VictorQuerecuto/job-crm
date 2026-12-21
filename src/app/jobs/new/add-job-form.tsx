"use client";

import { useActionState } from "react";
import { Card, PillButton, PillLink } from "@/ui";
import { addJob, type AddJobState } from "./actions";

export function AddJobForm() {
  const [state, action, pending] = useActionState<AddJobState, FormData>(addJob, {});
  return (
    <Card as="section">
      <form action={action} className="form">
        <label className="field">
          <span className="field__label">Posting URL</span>
          <input name="url" type="url" required placeholder="https://bigcorp.wd5.myworkdayjobs.com/…" />
        </label>
        <div className="form__row">
          <label className="field">
            <span className="field__label">Company</span>
            <input name="company" required />
          </label>
          <label className="field">
            <span className="field__label">Title</span>
            <input name="title" required />
          </label>
        </div>
        <div className="form__row">
          <label className="field">
            <span className="field__label">Location</span>
            <input name="location" placeholder="Miami, FL" />
          </label>
          <label className="field field--inline">
            <input name="remote" type="checkbox" />
            <span>Remote</span>
          </label>
        </div>
        <label className="field">
          <span className="field__label">Description</span>
          <textarea name="description" required rows={12} placeholder="Paste the full job description" />
        </label>
        {state.error && <p className="form__error">{state.error}</p>}
        <div className="row">
          <PillButton type="submit" disabled={pending}>
            {pending ? "Adding…" : "Add job"}
          </PillButton>
          <PillLink href="/">Cancel</PillLink>
        </div>
      </form>
    </Card>
  );
}
