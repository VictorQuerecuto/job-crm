"use server";

import { redirect } from "next/navigation";
import { feedFiltersFromQuery, feedFiltersToQuery } from "@/core/feed-filters";
import { getCrm } from "@/server/crm";

/** Saves the current filters (passed as a query string) as a named SavedView and selects it. */
export async function saveViewAction(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const params = new URLSearchParams(String(formData.get("query") ?? ""));
  const filters = feedFiltersFromQuery({
    q: params.get("q") ?? undefined,
    not: params.get("not") ?? undefined,
    loc: params.getAll("loc"),
    days: params.get("days") ?? undefined,
  });
  if (!name) redirect(`/?${feedFiltersToQuery(filters)}`);
  const view = await getCrm().saveView(name, filters);
  redirect(`/?view=${view.id}`);
}

export async function deleteViewAction(formData: FormData) {
  await getCrm().deleteView(Number(formData.get("id")));
  redirect("/");
}
