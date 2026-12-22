import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { CoreContext } from "./context";
import { jobs } from "./db/schema";
import { combineKeywords, fitScore, profileKeywords, type Keyword } from "./fit-score";
import type { FitSettings, Settings } from "./settings";

/** The master profile as shown on the Profile page. */
export type Profile =
  | { ok: true; path: string; markdown: string; keywords: Keyword[] }
  | { ok: false; path: string; error: string };

const DEFAULT_FIT_SETTINGS: FitSettings = { keywords: [] };

/** Fit scores: keyword overlap of each Job with the master profile plus the extra keywords Setting. */
export function createFit(ctx: CoreContext, { settings, profilePath }: { settings: Settings; profilePath: string }) {
  const { db, ports, userId } = ctx;

  function loadFitSettings(): FitSettings {
    return { ...DEFAULT_FIT_SETTINGS, ...settings.read("fit", {}) };
  }

  /** The master profile text, or null when the file can't be read. */
  async function readProfile(): Promise<string | null> {
    try {
      return await ports.fs.readText(profilePath);
    } catch {
      return null;
    }
  }

  /** What the current scores were computed from, so a changed profile file can be detected. */
  async function fitInputs() {
    const fit = loadFitSettings();
    const profile = await readProfile();
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([profilePath, profile, fit.keywords]))
      .digest("hex");
    return { fit, profile, fingerprint };
  }

  /** Recomputes the fit score of every one of this user's Jobs. */
  async function rescoreAll(): Promise<void> {
    const { fit, profile, fingerprint } = await fitInputs();
    const keywords = combineKeywords(profile ? profileKeywords(profile) : [], fit.keywords);
    const rows = db
      .select({ id: jobs.id, title: jobs.title, description: jobs.description })
      .from(jobs)
      .where(eq(jobs.userId, userId))
      .all();
    db.transaction((tx) => {
      for (const row of rows) {
        tx.update(jobs).set({ fitScore: fitScore(keywords, row) }).where(eq(jobs.id, row.id)).run();
      }
    });
    settings.write("fit.scoredWith", fingerprint);
  }

  /** Recomputes fit scores if the profile file (or settings) changed since they were last computed. */
  async function refreshFitScores(): Promise<{ rescored: boolean }> {
    const { fingerprint } = await fitInputs();
    if (fingerprint === settings.read("fit.scoredWith", null)) return { rescored: false };
    await rescoreAll();
    return { rescored: true };
  }

  return {
    rescoreAll,
    refreshFitScores,

    operations: {
      async getFitSettings(): Promise<FitSettings> {
        return loadFitSettings();
      },

      /** Saves fit-score settings and recomputes every Job's fit score. */
      async updateFitSettings(changes: Partial<FitSettings>): Promise<FitSettings> {
        const current = loadFitSettings();
        const next: FitSettings = {
          keywords: changes.keywords ? [...new Set(changes.keywords.map((k) => k.trim()).filter(Boolean))] : current.keywords,
        };
        settings.write("fit", next);
        await rescoreAll();
        return next;
      },

      /** The master profile, read-only, with the weighted keywords the fit score takes from it. */
      async getProfile(): Promise<Profile> {
        const markdown = await readProfile();
        if (markdown === null) return { ok: false, path: profilePath, error: `Couldn't read the master profile at ${profilePath}.` };
        return { ok: true, path: profilePath, markdown, keywords: profileKeywords(markdown) };
      },

      refreshFitScores,
    },
  };
}

export type Fit = ReturnType<typeof createFit>;
