import { describe, expect, it } from "vitest";
import type { Issue } from "@paperclipai/shared";
import {
  buildMonthGrid,
  categorize,
  categoryColor,
  dateKeyFromDate,
  groupByDay,
  monthRange,
  shiftMonth,
  toDateKey,
  UNCATEGORIZED_COLOR,
} from "./issue-calendar";

const label = (name: string, color = "#000000") => ({ name, color });
const issue = (id: string, plannedDate: string | null, labels: { name: string; color: string }[] = []) =>
  ({ id, identifier: id, title: id, status: "todo", plannedDate, labels }) as unknown as Issue;

describe("date helpers", () => {
  it("zero-pads date keys and derives them from local dates", () => {
    expect(toDateKey(2026, 0, 5)).toBe("2026-01-05");
    expect(dateKeyFromDate(new Date(2026, 11, 22, 23, 59))).toBe("2026-12-22");
  });

  it("shifts months across year boundaries in both directions", () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
    expect(shiftMonth({ year: 2026, month: 5 }, 0)).toEqual({ year: 2026, month: 5 });
    expect(shiftMonth({ year: 2026, month: 5 }, -18)).toEqual({ year: 2024, month: 11 });
  });

  it("returns the inclusive first and last day of a month", () => {
    expect(monthRange(2026, 11)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange(2028, 1)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange(2027, 1)).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
});

describe("buildMonthGrid", () => {
  it("builds Monday-first weeks padded with neighbouring months", () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = buildMonthGrid(2026, 11, new Date(2026, 11, 22));
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]![0]!.date).toBe("2026-11-30");
    expect(weeks[0]![0]!.inMonth).toBe(false);
    expect(weeks[0]![1]!.date).toBe("2026-12-01");
    expect(weeks[0]![1]!.inMonth).toBe(true);
    const last = weeks[weeks.length - 1]!;
    expect(last[6]!.date).toBe("2027-01-03");
    expect(last[6]!.inMonth).toBe(false);
    expect(weeks.flat().filter((day) => day.inMonth)).toHaveLength(31);
  });

  it("marks only today", () => {
    const today = buildMonthGrid(2026, 11, new Date(2026, 11, 22)).flat().filter((day) => day.isToday);
    expect(today.map((day) => day.date)).toEqual(["2026-12-22"]);
  });

  it("needs only four rows when February starts on a Monday", () => {
    // 2027-02-01 is a Monday and the month has 28 days.
    expect(buildMonthGrid(2027, 1)).toHaveLength(4);
  });

  it("does not mark today when browsing another month", () => {
    expect(buildMonthGrid(2027, 5, new Date(2026, 11, 22)).flat().some((day) => day.isToday)).toBe(false);
  });
});

describe("categorize", () => {
  it("matches the Desarrollo and Contenido labels case-insensitively", () => {
    expect(categorize([label("desarrollo")])).toBe("development");
    expect(categorize([label(" Contenido ")])).toBe("content");
  });

  it("prefers Desarrollo when both are present", () => {
    expect(categorize([label("Contenido"), label("Desarrollo")])).toBe("development");
  });

  it("returns null without a category label or without labels", () => {
    expect(categorize([label("bug")])).toBeNull();
    expect(categorize(undefined)).toBeNull();
  });
});

describe("categoryColor", () => {
  it("uses the label colour, falling back to the category default and then to grey", () => {
    expect(categoryColor("development", [label("Desarrollo", "#112233")])).toBe("#112233");
    expect(categoryColor("content", [])).toBe("#ec4899");
    expect(categoryColor("content", [label("Contenido", "")])).toBe("#ec4899");
    expect(categoryColor(null, [label("Desarrollo", "#112233")])).toBe(UNCATEGORIZED_COLOR);
    expect(categoryColor("development", undefined)).toBe("#3b82f6");
  });
});

describe("groupByDay", () => {
  const issues = [
    issue("PAP-10", "2026-12-22", [label("Desarrollo", "#111111")]),
    issue("PAP-2", "2026-12-22", [label("Contenido", "#222222")]),
    issue("PAP-3", "2026-12-23", []),
    issue("PAP-4", null, [label("Desarrollo")]),
  ];

  it("groups by planned day, skips unscheduled issues and orders by identifier numerically", () => {
    const byDay = groupByDay(issues, "all", [label("Desarrollo", "#111111"), label("Contenido", "#222222")]);
    expect([...byDay.keys()]).toEqual(["2026-12-22", "2026-12-23"]);
    expect(byDay.get("2026-12-22")!.map((entry) => entry.issue.id)).toEqual(["PAP-2", "PAP-10"]);
    expect(byDay.get("2026-12-22")!.map((entry) => entry.color)).toEqual(["#222222", "#111111"]);
    expect(byDay.get("2026-12-23")![0]!.category).toBeNull();
  });

  it("filters by category", () => {
    expect([...groupByDay(issues, "development").values()].flat().map((entry) => entry.issue.id)).toEqual(["PAP-10"]);
    expect([...groupByDay(issues, "content").values()].flat().map((entry) => entry.issue.id)).toEqual(["PAP-2"]);
  });

  it("falls back to the id when an issue has no identifier", () => {
    const noIdentifier = { ...issue("b", "2026-12-22"), identifier: null } as unknown as Issue;
    const other = { ...issue("a", "2026-12-22"), identifier: null } as unknown as Issue;
    expect(groupByDay([noIdentifier, other], "all").get("2026-12-22")!.map((e) => e.issue.id)).toEqual(["a", "b"]);
  });
});
