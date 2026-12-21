"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

function revalidate(id: number) {
  revalidatePath("/applications");
  revalidatePath(`/applications/${id}`);
}

/** Tailor button: moves the Application to Tailoring and lets the provider run in the background. */
export async function startTailoring(form: FormData): Promise<void> {
  const id = Number(form.get("applicationId"));
  const { finished } = await getCrm().startTailoring(id);
  // Runs on in this server process after the response; `finished` never rejects.
  void finished.then(() => revalidate(id));
  revalidate(id);
}

/** Polled while the Application is in Tailoring. */
export async function tailoringStatus(id: number): Promise<string | null> {
  return (await getCrm().getApplication(id))?.status ?? null;
}

/** Manual bridge watcher: links a new matching PDF from the Resumes folder if one has appeared. */
export async function checkResumesFolder(id: number): Promise<boolean> {
  const { linked } = await getCrm().linkResumeFromFolder(id);
  if (linked) revalidate(id);
  return linked !== null;
}
