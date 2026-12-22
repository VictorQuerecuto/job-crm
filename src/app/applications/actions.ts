"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isApplicationStatus } from "@/core/status";
import { getCrm } from "@/server/crm";
import { revalidateApplication } from "./revalidate";

/** Feed card "Save": creates (or finds) the Application and opens it. */
export async function saveJob(form: FormData): Promise<void> {
  const application = await getCrm().saveJob(Number(form.get("jobId")));
  revalidatePath("/applications");
  revalidatePath("/");
  redirect(`/applications/${application.id}`);
}

/** Status select on the board and the Application page. The status machine rejects invalid moves. */
export async function changeStatus(form: FormData): Promise<void> {
  const to = String(form.get("status"));
  if (!isApplicationStatus(to)) throw new Error(`Unknown status: ${to}`);
  const id = Number(form.get("applicationId"));
  await getCrm().changeStatus(id, to);
  revalidateApplication(id);
}
