// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_CATEGORIES } from "@/lib/issue-calendar";
import { IssueCalendar } from "./IssueCalendar";

const mockIssuesApi = vi.hoisted(() => ({
  list: vi.fn(),
  listLabels: vi.fn(),
  createLabel: vi.fn(),
}));
const mockSetBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/issues", () => ({ issuesApi: mockIssuesApi }));
vi.mock("@/context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mockSetBreadcrumbs }),
}));
vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const DEV = { id: "l1", name: "Desarrollo", color: "teal" };
const CONTENT = { id: "l2", name: "Contenido", color: "navy" };

function makeIssue(id: number, plannedDate: string, labels: typeof DEV[], status = "todo") {
  return { id: `id-${id}`, identifier: `PAP-${id}`, title: `Task ${id}`, status, plannedDate, labels };
}

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("IssueCalendar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
    mockIssuesApi.list.mockReset();
    mockIssuesApi.listLabels.mockReset().mockResolvedValue([DEV, CONTENT]);
    mockIssuesApi.createLabel.mockReset().mockResolvedValue({});
    mockSetBreadcrumbs.mockReset();
    mockIssuesApi.list.mockResolvedValue([
      makeIssue(1, "2026-12-22", [DEV]),
      makeIssue(2, "2026-12-22", [CONTENT]),
      makeIssue(3, "2026-12-24", [], "done"),
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  async function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    flushSync(() =>
      root.render(
        <QueryClientProvider client={client}>
          <IssueCalendar />
        </QueryClientProvider>,
      ),
    );
    await settle();
  }

  const cell = (date: string) => container.querySelector(`[data-date="${date}"]`)!;
  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text))!;
  const click = async (element: Element) => {
    flushSync(() => (element as HTMLElement).click());
    await settle();
  };

  it("requests the visible month, sets breadcrumbs and places issues on their days with links", async () => {
    await renderPage();

    expect(mockIssuesApi.list).toHaveBeenCalledWith({ plannedFrom: "2026-12-01", plannedTo: "2026-12-31", limit: 1000 });
    expect(mockSetBreadcrumbs).toHaveBeenCalledWith([{ label: "Calendar" }]);
    expect(container.querySelector("h1")!.textContent).toMatch(/2026/);
    const links = [...cell("2026-12-22").querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/issues/PAP-1", "/issues/PAP-2"]);
    expect(links.map((link) => link.getAttribute("data-category"))).toEqual(["development", "content"]);
    expect((links[0] as HTMLElement).style.borderLeftColor).toBe("teal");
    expect((links[1] as HTMLElement).style.borderLeftColor).toBe("navy");
    expect(container.textContent).toContain("3 planned");
    expect(cell("2026-12-24").querySelector("a")!.className).toContain("line-through");
    expect(cell("2026-12-22").querySelector('[aria-current="date"]')).not.toBeNull();
  });

  it("filters by category and back to all", async () => {
    await renderPage();

    await click(button("Contenido"));
    expect(cell("2026-12-22").querySelectorAll("a")).toHaveLength(1);
    expect(cell("2026-12-22").querySelector("a")!.getAttribute("data-category")).toBe("content");
    expect(cell("2026-12-24").querySelectorAll("a")).toHaveLength(0);
    expect(button("Contenido").getAttribute("aria-pressed")).toBe("true");

    await click(button("Desarrollo"));
    expect(cell("2026-12-22").querySelector("a")!.getAttribute("data-category")).toBe("development");

    await click(button("All"));
    expect(cell("2026-12-22").querySelectorAll("a")).toHaveLength(2);
  });

  it("navigates between months and back to today", async () => {
    await renderPage();

    await click(container.querySelector('[aria-label="Next month"]')!);
    expect(mockIssuesApi.list).toHaveBeenLastCalledWith({ plannedFrom: "2027-01-01", plannedTo: "2027-01-31", limit: 1000 });
    expect(container.querySelector('[data-date="2027-01-15"]')).not.toBeNull();

    await click(container.querySelector('[aria-label="Previous month"]')!);
    await click(container.querySelector('[aria-label="Previous month"]')!);
    expect(mockIssuesApi.list).toHaveBeenLastCalledWith({ plannedFrom: "2026-11-01", plannedTo: "2026-11-30", limit: 1000 });

    await click(button("Today"));
    expect(mockIssuesApi.list).toHaveBeenLastCalledWith({ plannedFrom: "2026-12-01", plannedTo: "2026-12-31", limit: 1000 });
  });

  it("collapses crowded days behind a +N more control", async () => {
    mockIssuesApi.list.mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => makeIssue(index + 1, "2026-12-10", [DEV])),
    );
    await renderPage();

    expect(cell("2026-12-10").querySelectorAll("a")).toHaveLength(4);
    await click(button("+2 more"));
    expect(cell("2026-12-10").querySelectorAll("a")).toHaveLength(6);
    expect(container.textContent).not.toContain("more");
  });

  it("offers to create the category labels when they are missing", async () => {
    mockIssuesApi.listLabels.mockResolvedValue([DEV]);
    await renderPage();

    expect(container.textContent).toContain("Missing category labels: Contenido");
    await click(button("Create labels"));
    expect(mockIssuesApi.createLabel).toHaveBeenCalledTimes(1);
    expect(mockIssuesApi.createLabel).toHaveBeenCalledWith({ name: "Contenido", color: CALENDAR_CATEGORIES[1].color });
  });

  it("does not show the missing-labels banner when both categories exist", async () => {
    await renderPage();
    expect(container.textContent).not.toContain("Missing category labels");
  });

  it("surfaces load errors instead of an empty calendar", async () => {
    mockIssuesApi.list.mockRejectedValue(new Error("boom"));
    await renderPage();

    expect(container.querySelector('[role="alert"]')!.textContent).toContain("boom");
  });

  it("reports non-Error load failures as unknown errors", async () => {
    mockIssuesApi.list.mockRejectedValue("nope");
    await renderPage();

    expect(container.querySelector('[role="alert"]')!.textContent).toContain("unknown error");
  });

  it("falls back to the issue id when there is no identifier", async () => {
    mockIssuesApi.list.mockResolvedValue([{ ...makeIssue(9, "2026-12-05", []), identifier: null }]);
    await renderPage();

    const link = cell("2026-12-05").querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/issues/id-9");
    expect(link.getAttribute("title")).toBe("Task 9");
  });

  it("shows a skeleton while loading", () => {
    mockIssuesApi.list.mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    flushSync(() =>
      root.render(
        <QueryClientProvider client={client}>
          <IssueCalendar />
        </QueryClientProvider>,
      ),
    );
    expect(container.querySelector('[data-testid="issue-calendar"]')).toBeNull();
  });
});
