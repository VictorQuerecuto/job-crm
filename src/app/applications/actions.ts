"use server";

import { revalidatePath } from "next/cache";
import { isApplicationStatus } from "@/core/status";
import { getCrm } from "@/server/crm";
import { revalidateApplication } from "./revalidate";

/**
 * "Save" on a Feed card or a job page: creates (or finds) the Application in Saved. No redirect, so
 * the user stays where they were: on the Feed page (its URL keeps the page) the Job drops off it,
 * and the job page re-renders in its saved state.
 */
export async function saveJob(form: FormData): Promise<void> {
  const jobId = Number(form.get("jobId"));
  await getCrm().saveJob(jobId);
  revalidatePath("/applications");
  revalidatePath("/");
  revalidatePath(`/jobs/${jobId}`);
}

/** Status select on the board and the Application page. The status machine rejects invalid moves. */
export async function changeStatus(form: FormData): Promise<void> {
  const to = String(form.get("status"));
  if (!isApplicationStatus(to)) throw new Error(`Unknown status: ${to}`);
  const id = Number(form.get("applicationId"));
  await getCrm().changeStatus(id, to);
  revalidateApplication(id);
}
