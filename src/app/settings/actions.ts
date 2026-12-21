"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/** Saves the fit-score settings form; the CRM recomputes every Job's fit score. */
export async function saveFitSettings(form: FormData): Promise<void> {
  const keywords = String(form.get("keywords") ?? "").split(/[\n,]/);
  await getCrm().updateFitSettings({ keywords });
  revalidatePath("/");
  revalidatePath("/settings");
  revalidatePath("/profile");
}
