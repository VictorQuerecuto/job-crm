"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/** Saves the fit-score settings form; the CRM recomputes every Job's fit score. */
export async function saveFitSettings(form: FormData): Promise<void> {
  const keywords = String(form.get("keywords") ?? "").split(/[\n,]/);
  const profilePath = String(form.get("profilePath") ?? "");
  await getCrm().updateFitSettings({ keywords, profilePath });
  revalidatePath("/");
  revalidatePath("/settings");
  revalidatePath("/profile");
}
