import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { userAgentPreferences } from "@paperclipai/db";
import { agentResponseLanguageName, type UserAgentPreferences } from "@paperclipai/shared";
import { instanceSettingsService } from "./instance-settings.js";

function validCode(value: string | null | undefined): string | null {
  return agentResponseLanguageName(value) ? (value as string).trim().toLowerCase() : null;
}

export function userAgentPreferencesService(db: Db) {
  const instanceSettings = instanceSettingsService(db);

  async function resolve(userId: string | null | undefined, stored?: string | null) {
    const instanceDefaultLanguage = validCode((await instanceSettings.getGeneral()).agentResponseLanguage);
    const responseLanguage = validCode(stored);
    return {
      responseLanguage,
      instanceDefaultLanguage,
      effectiveLanguage: responseLanguage ?? instanceDefaultLanguage,
    } satisfies UserAgentPreferences;
  }

  return {
    async get(userId: string): Promise<UserAgentPreferences> {
      const row = await db.query.userAgentPreferences.findFirst({
        where: eq(userAgentPreferences.userId, userId),
      });
      return resolve(userId, row?.responseLanguage ?? null);
    },

    async upsert(userId: string, responseLanguage: string | null): Promise<UserAgentPreferences> {
      const now = new Date();
      await db
        .insert(userAgentPreferences)
        .values({ userId, responseLanguage, updatedAt: now })
        .onConflictDoUpdate({
          target: [userAgentPreferences.userId],
          set: { responseLanguage, updatedAt: now },
        });
      return resolve(userId, responseLanguage);
    },

    /** Language code agents must use for a run, or null for no directive. */
    async resolveEffectiveLanguage(responsibleUserId: string | null | undefined): Promise<string | null> {
      if (!responsibleUserId) return (await resolve(null)).effectiveLanguage;
      return (await this.get(responsibleUserId)).effectiveLanguage;
    },
  };
}
