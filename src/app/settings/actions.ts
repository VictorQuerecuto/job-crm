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

const lines = (form: FormData, key: string) => String(form.get(key) ?? "").split("\n");

/** Saves the loose-filter config; it decides what later syncs store. */
export async function saveLooseFilterConfig(form: FormData): Promise<void> {
  await getCrm().updateLooseFilterConfig({
    titleInclude: lines(form, "titleInclude"),
    titleExclude: lines(form, "titleExclude"),
    extraLocations: lines(form, "extraLocations"),
  });
  revalidatePath("/");
  revalidatePath("/settings");
}
