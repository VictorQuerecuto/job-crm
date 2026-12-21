import type { Company } from "../db/schema";
import { greenhouse } from "./greenhouse";
import type { AtsClient } from "./types";

/** ATS clients by Company.ats. Companies whose ATS has no client here are not polled. */
export const atsClients: Partial<Record<Company["ats"], AtsClient>> = {
  greenhouse,
};

export type { AtsClient, BoardFetch, NormalizedJob } from "./types";
