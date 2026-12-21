"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/** Apply button: opens the posting in the browser and shows the tailored PDF in Finder. Changes nothing. */
export async function openApplication(id: number): Promise<void> {
  await getCrm().apply(id);
}

/** "Did you submit?" ✅: marks the Application Applied as of now. */
export async function confirmSubmitted(id: number): Promise<void> {
  await getCrm().confirmSubmitted(id);
  revalidatePath("/applications");
  revalidatePath(`/applications/${id}`);
}
