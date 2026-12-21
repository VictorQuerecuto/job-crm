"use server";

import { revalidatePath } from "next/cache";
import { getCrm } from "@/server/crm";

/** Notes, Contacts and follow-ups on the Application page. */

function refresh(applicationId: number) {
  revalidatePath("/applications");
  revalidatePath(`/applications/${applicationId}`);
}

const applicationIdOf = (form: FormData) => Number(form.get("applicationId"));
const text = (form: FormData, key: string) => String(form.get(key) ?? "");

export async function addNote(form: FormData): Promise<void> {
  const id = applicationIdOf(form);
  await getCrm().addNote(id, text(form, "body"));
  refresh(id);
}

/** Saves the follow-up date; an empty date (or the Clear button) removes it. */
export async function setFollowUp(form: FormData): Promise<void> {
  const id = applicationIdOf(form);
  const date = form.get("clear") ? "" : text(form, "followUpOn");
  await getCrm().setFollowUp(id, date || null);
  refresh(id);
}

/** Creates a Contact and links it to the Application it was added from. */
export async function createAndLinkContact(form: FormData): Promise<void> {
  const id = applicationIdOf(form);
  const crm = getCrm();
  const contact = await crm.createContact({
    name: text(form, "name"),
    role: text(form, "role"),
    email: text(form, "email"),
    linkedin: text(form, "linkedin"),
    company: text(form, "company"),
  });
  await crm.linkContact(id, contact.id);
  refresh(id);
}

export async function linkContact(form: FormData): Promise<void> {
  const id = applicationIdOf(form);
  await getCrm().linkContact(id, Number(form.get("contactId")));
  refresh(id);
}

export async function unlinkContact(form: FormData): Promise<void> {
  const id = applicationIdOf(form);
  await getCrm().unlinkContact(id, Number(form.get("contactId")));
  refresh(id);
}
