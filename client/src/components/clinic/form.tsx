import * as React from "react";
import { cn } from "@/lib/utils";

// Native select styled to match the shadcn inputs (no extra dependency).
export function Select({
  className,
  children,
  ...props
}: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "tap h-10 w-full appearance-none rounded-xl border border-input bg-card px-3 pr-9 text-sm shadow-sm transition-colors",
        "bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 20 20%22 fill=%22%2364748b%22%3E%3Cpath d=%22M5.5 7.5 10 12l4.5-4.5%22 stroke=%22%2364748b%22 stroke-width=%221.6%22 fill=%22none%22 stroke-linecap=%22round%22/%3E%3C/svg%3E')]",
        "bg-[length:18px_18px] bg-[position:right_0.6rem_center] bg-no-repeat",
        "focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

// Native textarea, same treatment as Select/Input.
export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "w-full rounded-xl border border-input bg-card px-3 py-2 text-sm shadow-sm transition-colors",
        "placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
