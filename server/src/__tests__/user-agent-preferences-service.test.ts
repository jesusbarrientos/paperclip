import { describe, expect, it } from "vitest";
import type { Db } from "@paperclipai/db";
import { userAgentPreferencesService } from "../services/user-agent-preferences.js";

function stubDb(opts: { general?: Record<string, unknown>; userLanguage?: string | null }) {
  return {
    select: () => ({
      from: () => ({
        where: () =>
          Promise.resolve([
            {
              id: "row-1",
              singletonKey: "default",
              defaultEnvironmentId: null,
              general: opts.general ?? {},
              experimental: {},
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ]),
      }),
    }),
    query: {
      userAgentPreferences: {
        findFirst: async () =>
          opts.userLanguage === undefined ? undefined : { responseLanguage: opts.userLanguage },
      },
    },
  } as unknown as Db;
}

describe("userAgentPreferencesService.resolveEffectiveLanguage", () => {
  it("prefers the user's choice over the instance default", async () => {
    const svc = userAgentPreferencesService(stubDb({ general: { agentResponseLanguage: "es" }, userLanguage: "en" }));
    expect(await svc.resolveEffectiveLanguage("user-1")).toBe("en");
  });

  it("falls back to the instance default", async () => {
    const svc = userAgentPreferencesService(stubDb({ general: { agentResponseLanguage: "es" } }));
    expect(await svc.resolveEffectiveLanguage("user-1")).toBe("es");
    expect(await svc.resolveEffectiveLanguage(null)).toBe("es");
  });

  it("returns null when nothing is configured", async () => {
    const svc = userAgentPreferencesService(stubDb({}));
    expect(await svc.resolveEffectiveLanguage("user-1")).toBeNull();
  });

  it("ignores stored codes that are no longer supported", async () => {
    const svc = userAgentPreferencesService(stubDb({ userLanguage: "xx" }));
    expect(await svc.resolveEffectiveLanguage("user-1")).toBeNull();
  });
});
