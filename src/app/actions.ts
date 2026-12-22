"use server";

import { redirect } from "next/navigation";
import { feedFiltersFromSearchParams, feedFiltersToQuery } from "@/core/feed-filters";
import { getCrm } from "@/server/crm";

/** Saves the current filters (passed as a query string) as a named SavedView and selects it. */
export async function saveViewAction(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const params = new URLSearchParams(String(formData.get("query") ?? ""));
  const filters = feedFiltersFromSearchParams(params);
  if (!name) redirect(`/?${feedFiltersToQuery(filters)}`);
  const view = await getCrm().saveView(name, filters);
  redirect(`/?view=${view.id}`);
}

export async function deleteViewAction(formData: FormData) {
  await getCrm().deleteView(Number(formData.get("id")));
  redirect("/");
}
