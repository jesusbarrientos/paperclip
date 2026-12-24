import { describe, expect, it } from "vitest";
import {
  agentResponseLanguageName,
  renderAgentResponseLanguageNote,
} from "./agent-response-language.js";
import { upsertUserAgentPreferencesSchema } from "./validators/agent-preferences.js";
import { instanceGeneralSettingsSchema } from "./validators/instance.js";
import { applyOperatorGeneralDefaults, parseSettingDefaults } from "./setting-defaults.js";

describe("agent response language", () => {
  it("maps codes to names, case-insensitively", () => {
    expect(agentResponseLanguageName("es")).toBe("Spanish");
    expect(agentResponseLanguageName(" EN ")).toBe("English");
    expect(agentResponseLanguageName("xx")).toBeNull();
    expect(agentResponseLanguageName(null)).toBeNull();
  });

  it("renders a prompt note only for known languages", () => {
    expect(renderAgentResponseLanguageNote("es")).toContain("in Spanish");
    expect(renderAgentResponseLanguageNote("en")).toContain("in English");
    expect(renderAgentResponseLanguageNote("xx")).toBe("");
    expect(renderAgentResponseLanguageNote(undefined)).toBe("");
  });

  it("validates the preference payload", () => {
    expect(upsertUserAgentPreferencesSchema.parse({ responseLanguage: "es" })).toEqual({ responseLanguage: "es" });
    expect(upsertUserAgentPreferencesSchema.parse({ responseLanguage: null })).toEqual({ responseLanguage: null });
    expect(upsertUserAgentPreferencesSchema.safeParse({ responseLanguage: "klingon" }).success).toBe(false);
    expect(upsertUserAgentPreferencesSchema.safeParse({}).success).toBe(false);
  });

  it("defaults the instance setting to null and accepts an operator default", () => {
    const general = instanceGeneralSettingsSchema.parse({});
    expect(general.agentResponseLanguage).toBeNull();
    const { defaults } = parseSettingDefaults('{"agentResponseLanguage":"es"}');
    expect(applyOperatorGeneralDefaults(general, defaults).agentResponseLanguage).toBe("es");
    expect(
      applyOperatorGeneralDefaults({ ...general, agentResponseLanguage: "en" }, defaults).agentResponseLanguage,
    ).toBe("en");
    expect(() => parseSettingDefaults('{"agentResponseLanguage":"klingon"}')).toThrow();
  });
});
