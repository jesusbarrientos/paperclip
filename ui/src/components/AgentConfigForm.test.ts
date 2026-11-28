import { describe, expect, it } from "vitest";
import {
  resolvePaperclipRunnerTransitionModel,
  supportsAdapterModelRefresh,
} from "./AgentConfigForm";

describe("supportsAdapterModelRefresh", () => {
  it("enables the model refresh action for Claude and Codex adapters", () => {
    expect(supportsAdapterModelRefresh("claude_local")).toBe(true);
    expect(supportsAdapterModelRefresh("codex_local")).toBe(true);
    expect(supportsAdapterModelRefresh("acpx_local")).toBe(false);
  });

  it("keeps the refresh action hidden for adapters without a live refresh hook", () => {
    expect(supportsAdapterModelRefresh("opencode_local")).toBe(true);
    expect(supportsAdapterModelRefresh("paperclip_runner")).toBe(true);
    expect(supportsAdapterModelRefresh("process")).toBe(false);
  });
});

describe("resolvePaperclipRunnerTransitionModel", () => {
  it("preserves Claude custom model IDs", () => {
    expect(resolvePaperclipRunnerTransitionModel("claude_local", "custom-claude-model")).toBe("custom-claude-model");
  });
  it("preserves an explicit model from codex_local", () => {
    expect(resolvePaperclipRunnerTransitionModel("codex_local", "gpt-5.5"))
      .toBe("gpt-5.5");
  });

  it("uses the current Codex default when the source model is blank", () => {
    expect(resolvePaperclipRunnerTransitionModel("codex_local", ""))
      .toBe("gpt-5.6-sol");
  });
});
