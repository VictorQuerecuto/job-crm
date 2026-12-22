"use server";

import { revalidatePath } from "next/cache";
import { isApplicationStatus } from "@/core/status";
import { getCrm } from "@/server/crm";
import { revalidateApplication } from "./revalidate";

/**
 * Feed card "Save": creates (or finds) the Application in Saved. No redirect, so like Dismiss
 * the user stays on the Feed page they were on (its URL keeps the page) and the Job drops off it.
 */
export async function saveJob(form: FormData): Promise<void> {
  await getCrm().saveJob(Number(form.get("jobId")));
  revalidatePath("/applications");
  revalidatePath("/");
}

/** Status select on the board and the Application page. The status machine rejects invalid moves. */
export async function changeStatus(form: FormData): Promise<void> {
  const to = String(form.get("status"));
  if (!isApplicationStatus(to)) throw new Error(`Unknown status: ${to}`);
  const id = Number(form.get("applicationId"));
  await getCrm().changeStatus(id, to);
  revalidateApplication(id);
}
