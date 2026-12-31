import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import {
  BS_MONTH_DAYS,
  BS_MONTHS_EN,
  BS_MONTHS_NE,
  BS_YEARS,
  adToBs,
  bsToAd,
  formatNepaliDate,
  todayISO,
  toNepaliDigits,
} from "@shared/clinic";
import { cn } from "@/lib/utils";

type BsMonth = { year: number; month: number };

type NepaliCalendarDateInputProps = {
  value: string;
  onChange: (adIso: string) => void;
  min?: string;
  max?: string;
  allowEmpty?: boolean;
  align?: "start" | "end";
  ariaLabel?: string;
  className?: string;
};

const WEEKDAYS_NE = ["आइत", "सोम", "मंगल", "बुध", "बिहि", "शुक्र", "शनि"];

function monthForDate(date: string): BsMonth | null {
  const bs = date ? adToBs(date) : null;
  return bs && BS_MONTH_DAYS[bs.year] ? { year: bs.year, month: bs.month } : null;
}

export function NepaliCalendarDateInput({
  value,
  onChange,
  min,
  max,
  allowEmpty = false,
  align = "start",
  ariaLabel = "Nepali date",
  className,
}: NepaliCalendarDateInputProps) {
  const today = todayISO();
  const initialMonth = useMemo(
    () => monthForDate(value) ?? monthForDate(today) ?? { year: 2083, month: 8 },
    [value, today],
  );
  const [viewMonth, setViewMonth] = useState(initialMonth);
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const monthDays = BS_MONTH_DAYS[viewMonth.year]?.[viewMonth.month - 1] ?? 30;
  const firstDayAd = bsToAd(viewMonth.year, viewMonth.month, 1);
  const firstWeekday = firstDayAd
    ? new Date(`${firstDayAd}T00:00:00.000Z`).getUTCDay()
    : 0;
  const dayCells = Array.from(
    { length: Math.ceil((firstWeekday + monthDays) / 7) * 7 },
    (_, index) => {
      const day = index - firstWeekday + 1;
      return day > 0 && day <= monthDays ? day : null;
    },
  );
  const selectedBs = value ? adToBs(value) : null;
  const canNavigatePrevious =
    viewMonth.month > 1 || BS_MONTH_DAYS[viewMonth.year - 1] !== undefined;
  const canNavigateNext =
    viewMonth.month < 12 || BS_MONTH_DAYS[viewMonth.year + 1] !== undefined;

  useEffect(() => {
    const selected = monthForDate(value);
    if (selected) setViewMonth(selected);
    else if (!allowEmpty) {
      setViewMonth(monthForDate(todayISO()) ?? { year: 2083, month: 8 });
    }
  }, [value, allowEmpty]);

  useEffect(() => {
    if (!isOpen) return;

    function closeOnOutsideClick(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setIsOpen(false);
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  function navigateMonth(offset: number) {
    let year = viewMonth.year;
    let month = viewMonth.month + offset;
    if (month < 1) {
      year -= 1;
      month = 12;
    } else if (month > 12) {
      year += 1;
      month = 1;
    }
    if (BS_YEARS.includes(year)) setViewMonth({ year, month });
  }

  function selectDay(day: number) {
    const adDate = bsToAd(viewMonth.year, viewMonth.month, day);
    if (!adDate || (min && adDate < min) || (max && adDate > max)) return;
    onChange(adDate);
    setIsOpen(false);
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((open) => !open)}
        className="flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-left text-[11px] font-medium shadow-xs hover:bg-muted/40"
      >
        <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn("truncate", !value && "text-muted-foreground")}>
          {value
            ? formatNepaliDate(value, { script: "ne", withBsSuffix: true })
            : allowEmpty
              ? "मिति छान्नुहोस्"
              : formatNepaliDate(today, { script: "ne", withBsSuffix: true })}
        </span>
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="नेपाली पात्रो"
          className={cn(
            "absolute top-full z-50 mt-1 w-[min(19rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="अघिल्लो महिना"
              disabled={!canNavigatePrevious}
              onClick={() => navigateMonth(-1)}
              className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="text-center">
              <div className="text-sm font-semibold">
                {BS_MONTHS_NE[viewMonth.month - 1]} {toNepaliDigits(viewMonth.year)}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {BS_MONTHS_EN[viewMonth.month - 1]} {viewMonth.year} BS
              </div>
            </div>
            <button
              type="button"
              aria-label="अर्को महिना"
              disabled={!canNavigateNext}
              onClick={() => navigateMonth(1)}
              className="inline-flex size-8 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS_NE.map((weekday) => (
              <div
                key={weekday}
                className="py-1 text-[10px] font-semibold text-muted-foreground"
              >
                {weekday}
              </div>
            ))}
            {dayCells.map((day, index) => {
              if (day === null) {
                return <span key={`empty-${index}`} className="size-8" />;
              }
              const adDate = bsToAd(viewMonth.year, viewMonth.month, day);
              const isDisabled =
                !adDate || Boolean((min && adDate < min) || (max && adDate > max));
              const isSelected =
                selectedBs?.year === viewMonth.year &&
                selectedBs.month === viewMonth.month &&
                selectedBs.day === day;
              const isToday = adDate === today;

              return (
                <button
                  key={day}
                  type="button"
                  disabled={isDisabled}
                  aria-label={`${toNepaliDigits(day)} ${BS_MONTHS_NE[viewMonth.month - 1]} ${toNepaliDigits(viewMonth.year)}`}
                  aria-pressed={isSelected}
                  onClick={() => selectDay(day)}
                  className={cn(
                    "inline-flex size-8 items-center justify-center rounded-md text-xs transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-30",
                    isSelected && "bg-primary text-primary-foreground hover:bg-primary",
                    isToday && !isSelected && "ring-1 ring-primary/50",
                  )}
                >
                  {toNepaliDigits(day)}
                </button>
              );
            })}
          </div>

          {allowEmpty && value && (
            <button
              type="button"
              onClick={() => {
                onChange("");
                setIsOpen(false);
              }}
              className="mt-2 w-full rounded-md py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              मिति हटाउनुहोस्
            </button>
          )}
        </div>
      )}
    </div>
  );
}
