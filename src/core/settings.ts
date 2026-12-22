import { and, eq } from "drizzle-orm";
import type { CoreContext } from "./context";
import { settings } from "./db/schema";
import type { LooseFilterConfig } from "./loose-filter";

/** Fit-score settings. The master profile itself is the tailor-resume skill's file; only extra keywords are editable. */
export interface FitSettings {
  /** Extra keywords on top of those taken from the profile. */
  keywords: string[];
}

/** Settings for the post-sync high-fit notification. */
export interface NotificationSettings {
  /** New Jobs with a fit score at or above this (0–100) count as matches. */
  fitThreshold: number;
}

/** Every Setting key and the JSON value stored under it. */
export interface SettingValues {
  fit: Partial<FitSettings>;
  /** Fingerprint of the profile and keywords the current fit scores were computed from. */
  "fit.scoredWith": string;
  notifications: Partial<NotificationSettings>;
  looseFilter: Partial<LooseFilterConfig>;
  staffingAgencyBlocklist: string[];
}

export type SettingKey = keyof SettingValues;

/** Typed key/value Settings for one user. */
export function createSettings({ db, userId }: CoreContext) {
  return {
    read<K extends SettingKey, F>(key: K, fallback: F): SettingValues[K] | F {
      const row = db
        .select({ value: settings.value })
        .from(settings)
        .where(and(eq(settings.userId, userId), eq(settings.key, key)))
        .get();
      return row ? (JSON.parse(row.value) as SettingValues[K]) : fallback;
    },

    write<K extends SettingKey>(key: K, value: SettingValues[K]): void {
      const json = JSON.stringify(value);
      db.insert(settings)
        .values({ userId, key, value: json })
        .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { value: json } })
        .run();
    },
  };
}

export type Settings = ReturnType<typeof createSettings>;
