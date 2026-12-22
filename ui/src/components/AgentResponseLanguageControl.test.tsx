// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentResponseLanguageControl } from "./AgentResponseLanguageControl";

const mockApi = vi.hoisted(() => ({ getMine: vi.fn(), updateMine: vi.fn() }));
vi.mock("@/api/userAgentPreferences", () => ({ userAgentPreferencesApi: mockApi }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("AgentResponseLanguageControl", () => {
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    container?.remove();
    container = null;
  });

  it("shows the user's language and the instance default fallback", async () => {
    mockApi.getMine.mockResolvedValue({
      responseLanguage: null,
      instanceDefaultLanguage: "es",
      effectiveLanguage: "es",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AgentResponseLanguageControl />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(container!.textContent).toContain("Instance default (Spanish)"));
    expect(container!.textContent).toContain("Agent response language");
    await act(async () => root.unmount());
  });
});
