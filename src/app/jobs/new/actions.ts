"use server";

import { redirect } from "next/navigation";
import { getCrm } from "@/server/crm";

export interface AddJobState {
  error?: string;
}

/** Server action behind the "+ Add job" form. */
export async function addJob(_prev: AddJobState, form: FormData): Promise<AddJobState> {
  const text = (name: string) => String(form.get(name) ?? "");
  try {
    await getCrm().addManualJob({
      company: text("company"),
      title: text("title"),
      url: text("url"),
      description: text("description"),
      location: text("location"),
      remote: form.get("remote") === "on",
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  redirect("/");
}
