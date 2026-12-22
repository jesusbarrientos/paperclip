import { X } from "lucide-react";

/**
 * Planned-day picker for an issue (DEV-25). Emits `YYYY-MM-DD` or `null` to clear;
 * the calendar page places the issue on that day.
 */
export function PlannedDateField({
  value,
  onChange,
}: {
  value: string | null | undefined;
  onChange: (next: string | null) => void;
}) {
  const current = value ?? "";
  return (
    <div className="flex min-w-0 items-center gap-1">
      <input
        type="date"
        aria-label="Planned date"
        value={current}
        className="min-w-0 rounded-sm border border-border bg-background px-2 py-1 text-xs"
        onChange={(event) => {
          const next = event.target.value || null;
          if (next !== (value ?? null)) onChange(next);
        }}
      />
      {current ? (
        <button
          type="button"
          aria-label="Clear planned date"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => onChange(null)}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
