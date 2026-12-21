"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/** Feed Refresh button: a manual sync. Only scheduled syncs send notifications. */
export async function refreshFeedAction(): Promise<void> {
  await getCrm().sync();
  revalidatePath("/");
}

/** Saves the notification fit threshold from Settings. */
export async function saveNotificationSettingsAction(formData: FormData): Promise<void> {
  await getCrm().updateNotificationSettings({ fitThreshold: Number(formData.get("fitThreshold")) });
  revalidatePath("/");
  revalidatePath("/settings");
}
