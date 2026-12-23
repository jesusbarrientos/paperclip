import { describe, expect, it } from "vitest";
import { isAiConnectionCompatible, type AiConnectionBinding } from "./ai-connections.js";

const id = "00000000-0000-4000-8000-000000000001";
const shared = (provider: AiConnectionBinding["provider"], method: "subscription" | "api_key") =>
  ({ provider, method, mode: "shared", connectionId: id, grantId: id }) as AiConnectionBinding;

describe("pi_local AI connection compatibility", () => {
  it("accepts Anthropic subscriptions and API keys for anthropic models", () => {
    expect(isAiConnectionCompatible(shared("anthropic", "subscription"), "pi_local", "anthropic/claude-sonnet-4-5")).toBe(true);
    expect(isAiConnectionCompatible(shared("anthropic", "api_key"), "pi_local", "anthropic/claude-sonnet-4-5")).toBe(true);
  });

  it("accepts API keys for OpenAI, OpenRouter and xAI models of the same provider", () => {
    expect(isAiConnectionCompatible(shared("openai", "api_key"), "pi_local", "openai/gpt-5")).toBe(true);
    expect(isAiConnectionCompatible(shared("openrouter", "api_key"), "pi_local", "openrouter/openai/gpt-5")).toBe(true);
    expect(isAiConnectionCompatible(shared("xai", "api_key"), "pi_local", "xai/grok-4")).toBe(true);
  });

  it("rejects OpenAI and xAI subscriptions, whose credentials are Codex/Grok CLI files Pi cannot read", () => {
    expect(isAiConnectionCompatible(shared("openai", "subscription"), "pi_local", "openai/gpt-5")).toBe(false);
    expect(isAiConnectionCompatible(shared("xai", "subscription"), "pi_local", "xai/grok-4")).toBe(false);
  });

  it("rejects a connection whose provider differs from the model's provider", () => {
    expect(isAiConnectionCompatible(shared("anthropic", "api_key"), "pi_local", "openai/gpt-5")).toBe(false);
    expect(isAiConnectionCompatible(shared("openrouter", "api_key"), "pi_local", "anthropic/claude-sonnet-4-5")).toBe(false);
  });

  it("runs the virtual router/* models on the connection", () => {
    expect(isAiConnectionCompatible(shared("anthropic", "subscription"), "pi_local", "router/auto")).toBe(true);
  });

  it("does not constrain the provider before a model is chosen", () => {
    expect(isAiConnectionCompatible(shared("anthropic", "api_key"), "pi_local")).toBe(true);
  });

  it("keeps the other adapters unchanged", () => {
    expect(isAiConnectionCompatible(shared("openai", "api_key"), "claude_local", "openai/gpt-5")).toBe(false);
    expect(isAiConnectionCompatible(shared("anthropic", "api_key"), "claude_local", "anything")).toBe(true);
  });
});
