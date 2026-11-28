import { describe, expect, it } from "vitest";
import { environmentDisplayLabel, isBuiltInEnvironment } from "./environment-display";

describe("environment display helpers", () => {
  it("identifies built-in rows by the Paperclip marker", () => {
    expect(isBuiltInEnvironment({ metadata: { managedByPaperclip: true } })).toBe(true);
    expect(isBuiltInEnvironment({ metadata: { managedByPaperclip: false } })).toBe(false);
    expect(isBuiltInEnvironment({ metadata: { source: "manual" } })).toBe(false);
    expect(isBuiltInEnvironment({ metadata: null })).toBe(false);
    expect(isBuiltInEnvironment(null)).toBe(false);
  });

  it("labels built-in rows by name alone and keeps the driver suffix elsewhere", () => {
    expect(
      environmentDisplayLabel({ name: "Local", driver: "local", metadata: { managedByPaperclip: true } }),
    ).toBe("Local");
    expect(environmentDisplayLabel({ name: "E2B", driver: "sandbox", metadata: null })).toBe("E2B · sandbox");
    expect(environmentDisplayLabel({ name: "Build box", driver: "ssh", metadata: {} })).toBe("Build box · ssh");
  });
});
