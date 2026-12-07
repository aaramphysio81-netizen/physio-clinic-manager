import * as React from "react";
import { cn } from "@/lib/utils";

// Section/selection primitives shared by every page. Kept here rather than in
// components/ui so they carry the app's own look (soft cards, pills, big taps).

/** Page title block: eyebrow + display title + optional action on the right. */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
  className,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="text-caption mb-1.5">{eyebrow}</p>}
        <h1 className="text-display">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** A soft panel with an optional header row. */
export function Panel({
  title,
  hint,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("card-soft overflow-hidden", className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-section">{title}</h2>}
            {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cn("p-4 sm:p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Small stage / status pill. */
export function Pill({
  children,
  tone = "bg-muted text-muted-foreground ring-border",
  className,
}: {
  children: React.ReactNode;
  tone?: string;
  className?: string;
}) {
  return <span className={cn("pill", tone, className)}>{children}</span>;
}

/** A single statistic tile: label, big value, optional footnote. */
export function Stat({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="card-soft flex flex-col justify-between gap-2 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-caption">{label}</p>
        {icon && (
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tone ?? "bg-secondary text-secondary-foreground")}>
            {icon}
          </span>
        )}
      </div>
      <div>
        <p className="font-display text-xl leading-none font-bold tracking-tight tabular-nums sm:text-2xl">{value}</p>
        {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/** Designed empty state — never a blank panel. */
export function EmptyState({
  icon,
  title,
  body,
  action,
  compact = false,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: string;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/30 text-center",
        compact ? "gap-1.5 px-4 py-7" : "gap-2.5 px-6 py-12",
      )}
    >
      {icon && (
        <span className="grid size-10 place-items-center rounded-xl bg-background text-muted-foreground shadow-sm">
          {icon}
        </span>
      )}
      <p className={cn("font-display font-semibold tracking-tight", compact ? "text-sm" : "text-base")}>{title}</p>
      {body && <p className={cn("max-w-xs text-muted-foreground", compact ? "text-xs" : "text-sm")}>{body}</p>}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}

/** Loading skeleton rows so a fetch never looks like an empty list. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="animate-pulse rounded-xl border bg-card p-3.5">
          <div className="h-3.5 w-1/3 rounded bg-muted" />
          <div className="mt-2 h-3 w-2/3 rounded bg-muted/70" />
        </div>
      ))}
    </div>
  );
}

/** Inline error with a retry affordance. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-5 py-7 text-center">
      <p className="text-sm font-semibold text-destructive">Couldn't load this</p>
      <p className="max-w-sm text-xs text-muted-foreground">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="mt-1 text-xs font-semibold text-primary underline underline-offset-4">
          Try again
        </button>
      )}
    </div>
  );
}

/** Field wrapper: label above, hint or error below. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[0.8rem] font-semibold text-foreground">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Segmented radio group (food / no food, payment method, filters). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-2", className)} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={active}
            className={cn(
              "tap flex flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-2.5 text-center transition",
              active
                ? "border-primary bg-primary/8 text-primary shadow-sm ring-1 ring-primary/25"
                : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:bg-secondary/60",
            )}
          >
            <span className="text-sm font-semibold">{o.label}</span>
            {o.hint && <span className="text-[0.68rem] leading-tight opacity-80">{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}
