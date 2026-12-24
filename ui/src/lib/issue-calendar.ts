import type { Issue, IssueLabel } from "@paperclipai/shared";

/** The two planning categories (DEV-25). They are ordinary issue labels matched by name. */
export const CALENDAR_CATEGORIES = [
  { key: "development", labelName: "Desarrollo", color: "#3b82f6" },
  { key: "content", labelName: "Contenido", color: "#ec4899" },
] as const;

export type CalendarCategoryKey = (typeof CALENDAR_CATEGORIES)[number]["key"];
export type CalendarFilter = CalendarCategoryKey | "all";

/** Colour for issues that carry neither category label. */
export const UNCATEGORIZED_COLOR = "#94a3b8";

export interface CalendarEntry {
  issue: Issue;
  category: CalendarCategoryKey | null;
  color: string;
}

export interface CalendarDay {
  /** `YYYY-MM-DD` */
  date: string;
  dayOfMonth: number;
  inMonth: boolean;
  isToday: boolean;
}

const pad = (value: number) => String(value).padStart(2, "0");

export function toDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

export function dateKeyFromDate(date: Date): string {
  return toDateKey(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Moves a `{year, month}` cursor (month is 0-based) by `delta` months. */
export function shiftMonth(
  cursor: { year: number; month: number },
  delta: number,
): { year: number; month: number } {
  const total = cursor.year * 12 + cursor.month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}

/** First and last day (inclusive, `YYYY-MM-DD`) of a month. */
export function monthRange(year: number, month: number): { from: string; to: string } {
  const lastDay = new Date(year, month + 1, 0).getDate();
  return { from: toDateKey(year, month, 1), to: toDateKey(year, month, lastDay) };
}

/**
 * Weeks (Monday-first) covering the month, padded with days of the neighbouring
 * months so every row has seven cells.
 */
export function buildMonthGrid(year: number, month: number, today: Date = new Date()): CalendarDay[][] {
  const todayKey = dateKeyFromDate(today);
  const first = new Date(year, month, 1);
  const leading = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
  const weeks: CalendarDay[][] = [];
  for (let cell = 0; cell < totalCells; cell += 1) {
    const date = new Date(year, month, 1 - leading + cell);
    const key = dateKeyFromDate(date);
    const day: CalendarDay = {
      date: key,
      dayOfMonth: date.getDate(),
      inMonth: date.getMonth() === month && date.getFullYear() === year,
      isToday: key === todayKey,
    };
    if (cell % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1]!.push(day);
  }
  return weeks;
}

/** Category of an issue from its labels; Desarrollo wins if both are present. */
export function categorize(labels: Pick<IssueLabel, "name">[] | undefined): CalendarCategoryKey | null {
  const names = new Set((labels ?? []).map((label) => label.name.trim().toLowerCase()));
  for (const category of CALENDAR_CATEGORIES) {
    if (names.has(category.labelName.toLowerCase())) return category.key;
  }
  return null;
}

/** Colour of a category: the colour of its label when it exists, else the default. */
export function categoryColor(
  category: CalendarCategoryKey | null,
  labels: Pick<IssueLabel, "name" | "color">[] | undefined,
): string {
  if (!category) return UNCATEGORIZED_COLOR;
  const spec = CALENDAR_CATEGORIES.find((entry) => entry.key === category)!;
  const label = (labels ?? []).find(
    (candidate) => candidate.name.trim().toLowerCase() === spec.labelName.toLowerCase(),
  );
  return label?.color || spec.color;
}

/** Groups scheduled issues by planned day after applying the category filter. */
export function groupByDay(
  issues: Issue[],
  filter: CalendarFilter,
  labels: Pick<IssueLabel, "name" | "color">[] = [],
): Map<string, CalendarEntry[]> {
  const byDay = new Map<string, CalendarEntry[]>();
  for (const issue of issues) {
    if (!issue.plannedDate) continue;
    const category = categorize(issue.labels);
    if (filter !== "all" && category !== filter) continue;
    const entry: CalendarEntry = { issue, category, color: categoryColor(category, labels) };
    const bucket = byDay.get(issue.plannedDate);
    if (bucket) bucket.push(entry);
    else byDay.set(issue.plannedDate, [entry]);
  }
  for (const bucket of byDay.values()) {
    bucket.sort((a, b) => (a.issue.identifier ?? a.issue.id).localeCompare(b.issue.identifier ?? b.issue.id, undefined, { numeric: true }));
  }
  return byDay;
}
