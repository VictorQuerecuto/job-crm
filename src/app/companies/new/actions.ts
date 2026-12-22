"use server";

import { getCrm } from "@/server/crm";

export interface AddCompanyState {
  error?: string;
  added?: { name: string; ats: string; slug: string; created: boolean };
}

/** Server action behind the "paste a careers URL" field. */
export async function addCompany(_prev: AddCompanyState, form: FormData): Promise<AddCompanyState> {
  const url = String(form.get("url") ?? "").trim();
  if (!url) return { error: "Paste a careers page or job board URL." };
  const result = await getCrm().addCompanyFromUrl(url);
  if (!result.ok) return { error: result.error };
  const { name, ats, slug } = result.company;
  return { added: { name, ats, slug, created: result.created } };
}
