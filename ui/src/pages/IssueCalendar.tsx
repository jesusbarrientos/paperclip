/**
 * Monthly planning calendar (DEV-25): issues placed on their planned date,
 * coloured by category (the Desarrollo / Contenido labels).
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { issuesApi } from "@/api/issues";
import { Button } from "@/components/ui/button";
import { PageSkeleton } from "@/components/PageSkeleton";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { Link } from "@/lib/router";
import { queryKeys } from "@/lib/queryKeys";
import { cn, issueUrl } from "@/lib/utils";
import {
  CALENDAR_CATEGORIES,
  UNCATEGORIZED_COLOR,
  buildMonthGrid,
  groupByDay,
  monthRange,
  shiftMonth,
  type CalendarFilter,
} from "@/lib/issue-calendar";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const VISIBLE_PER_DAY = 4;
const CLOSED_STATUSES = new Set(["done", "cancelled"]);

const FILTERS: { value: CalendarFilter; label: string }[] = [
  { value: "all", label: "All" },
  ...CALENDAR_CATEGORIES.map((category) => ({ value: category.key, label: category.labelName })),
];

export function IssueCalendar() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [filter, setFilter] = useState<CalendarFilter>("all");
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setBreadcrumbs([{ label: "Calendar" }]);
  }, [setBreadcrumbs]);

  const range = useMemo(() => monthRange(cursor.year, cursor.month), [cursor]);
  const weeks = useMemo(() => buildMonthGrid(cursor.year, cursor.month), [cursor]);

  const issuesQuery = useQuery({
    queryKey: queryKeys.issues.calendar(range.from, range.to),
    queryFn: () => issuesApi.list({ plannedFrom: range.from, plannedTo: range.to, limit: 1000 }),
  });
  const labelsQuery = useQuery({
    queryKey: queryKeys.issues.labels(),
    queryFn: () => issuesApi.listLabels(),
  });

  const labels = labelsQuery.data ?? [];
  const missingCategories = labelsQuery.data
    ? CALENDAR_CATEGORIES.filter(
        (category) =>
          !labels.some((label) => label.name.trim().toLowerCase() === category.labelName.toLowerCase()),
      )
    : [];

  const createCategories = useMutation({
    mutationFn: async () => {
      for (const category of missingCategories) {
        await issuesApi.createLabel({ name: category.labelName, color: category.color });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.issues.labels() }),
  });

  const byDay = useMemo(
    () => groupByDay(issuesQuery.data ?? [], filter, labels),
    [issuesQuery.data, filter, labels],
  );
  const total = useMemo(
    () => [...byDay.values()].reduce((sum, entries) => sum + entries.length, 0),
    [byDay],
  );

  const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(
    new Date(cursor.year, cursor.month, 1),
  );

  if (issuesQuery.isLoading) return <PageSkeleton variant="list" />;

  return (
    <div className="flex flex-col gap-4" data-testid="issue-calendar">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-semibold capitalize" aria-live="polite">{monthTitle}</h1>
          <span className="text-xs text-muted-foreground">{total} planned</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Previous month"
            onClick={() => setCursor((current) => shiftMonth(current, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const now = new Date();
              setCursor({ year: now.getFullYear(), month: now.getMonth() });
            }}
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Next month"
            onClick={() => setCursor((current) => shiftMonth(current, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Category filter">
        {FILTERS.map((option) => {
          const category = CALENDAR_CATEGORIES.find((entry) => entry.key === option.value);
          const active = filter === option.value;
          return (
            <Button
              key={option.value}
              variant={active ? "secondary" : "outline"}
              size="xs"
              aria-pressed={active}
              onClick={() => setFilter(option.value)}
            >
              {category ? (
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: labels.find((l) => l.name.toLowerCase() === category.labelName.toLowerCase())?.color ?? category.color }}
                  aria-hidden="true"
                />
              ) : null}
              {option.label}
            </Button>
          );
        })}
        <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span
            className="inline-block size-2 rounded-full"
            style={{ backgroundColor: UNCATEGORIZED_COLOR }}
            aria-hidden="true"
          />
          Uncategorized
        </span>
      </div>

      {missingCategories.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
          <span>
            Missing category labels: {missingCategories.map((category) => category.labelName).join(", ")}.
          </span>
          <Button size="xs" disabled={createCategories.isPending} onClick={() => createCategories.mutate()}>
            Create labels
          </Button>
        </div>
      ) : null}

      {issuesQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load planned issues: {issuesQuery.error instanceof Error ? issuesQuery.error.message : "unknown error"}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <div className="min-w-3xl overflow-hidden rounded-md border border-border">
          <div className="grid grid-cols-7 border-b border-border bg-muted/40">
            {WEEKDAYS.map((weekday) => (
              <div key={weekday} className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                {weekday}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week[0]!.date} className="grid grid-cols-7 border-b border-border last:border-b-0">
              {week.map((day) => {
                const entries = byDay.get(day.date) ?? [];
                const expanded = expandedDays.has(day.date);
                const shown = expanded ? entries : entries.slice(0, VISIBLE_PER_DAY);
                const hidden = entries.length - shown.length;
                return (
                  <div
                    key={day.date}
                    data-date={day.date}
                    className={cn(
                      "flex min-h-28 min-w-0 flex-col gap-1 border-r border-border p-1.5 last:border-r-0",
                      !day.inMonth && "bg-muted/30 text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center self-start rounded-full text-xs",
                        day.isToday && "bg-primary text-primary-foreground font-semibold",
                      )}
                      aria-current={day.isToday ? "date" : undefined}
                    >
                      {day.dayOfMonth}
                    </span>
                    {shown.map(({ issue, color, category }) => (
                      <Link
                        key={issue.id}
                        to={issueUrl(issue)}
                        title={`${issue.identifier ?? ""} ${issue.title}`.trim()}
                        data-category={category ?? "none"}
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 rounded-sm border-l-4 bg-card px-1.5 py-0.5 text-xs shadow-xs hover:bg-accent",
                          CLOSED_STATUSES.has(issue.status) && "text-muted-foreground line-through",
                        )}
                        style={{ borderLeftColor: color }}
                      >
                        <span className="truncate">{issue.title}</span>
                      </Link>
                    ))}
                    {hidden > 0 ? (
                      <button
                        type="button"
                        className="self-start text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setExpandedDays((current) => new Set(current).add(day.date))}
                      >
                        +{hidden} more
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
