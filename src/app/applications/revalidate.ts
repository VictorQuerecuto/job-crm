import { revalidatePath } from "next/cache";

/** After an Application changes: the board and its own page. */
export function revalidateApplication(applicationId: number): void {
  revalidatePath("/applications");
  revalidatePath(`/applications/${applicationId}`);
}
