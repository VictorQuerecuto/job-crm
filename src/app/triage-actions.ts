"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCrm } from "@/server/crm";

/**
 * Server actions for Feed triage and the staffing-agency blocklist. Thin wrappers over the CRM core.
 * On the Feed, triage revalidates without redirecting, so the Feed re-renders at the same URL, on the
 * same page. From a job page (the form sends `returnTo=feed`) it goes back to the Feed, since the Job
 * it was showing is now hidden.
 */

export async function dismissJobAction(formData: FormData): Promise<void> {
  await getCrm().dismissJob(Number(formData.get("jobId")));
  revalidatePath("/");
  returnToFeedIfAsked(formData);
}

export async function blockCompanyAction(formData: FormData): Promise<void> {
  await getCrm().blockCompany(Number(formData.get("companyId")));
  revalidatePath("/");
  returnToFeedIfAsked(formData);
}

function returnToFeedIfAsked(formData: FormData): void {
  if (formData.get("returnTo") === "feed") redirect("/");
}

export async function saveStaffingAgencyBlocklistAction(formData: FormData): Promise<void> {
  const names = String(formData.get("agencies") ?? "").split("\n");
  await getCrm().setStaffingAgencyBlocklist(names);
  revalidatePath("/settings");
}
