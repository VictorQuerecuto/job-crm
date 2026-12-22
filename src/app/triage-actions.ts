"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/**
 * Server actions for Feed triage and the staffing-agency blocklist. Thin wrappers over the CRM core.
 * Triage revalidates without redirecting, so the Feed re-renders at the same URL, on the same page.
 */

export async function dismissJobAction(formData: FormData): Promise<void> {
  await getCrm().dismissJob(Number(formData.get("jobId")));
  revalidatePath("/");
}

export async function blockCompanyAction(formData: FormData): Promise<void> {
  await getCrm().blockCompany(Number(formData.get("companyId")));
  revalidatePath("/");
}

export async function saveStaffingAgencyBlocklistAction(formData: FormData): Promise<void> {
  const names = String(formData.get("agencies") ?? "").split("\n");
  await getCrm().setStaffingAgencyBlocklist(names);
  revalidatePath("/settings");
}
