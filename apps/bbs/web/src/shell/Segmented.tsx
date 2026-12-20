import { cn } from "@herkules/ui/lib/utils";
import type { ReactNode } from "react";

/** Mark the chosen one with `data-on`: the router writes its own `aria-current` on links. */
export const SEGMENT =
  "flex h-7 flex-1 cursor-pointer items-center justify-center rounded-[4px] px-3 text-[13px] whitespace-nowrap text-muted-foreground hover:text-ink data-on:bg-surface data-on:font-medium data-on:text-ink";

/** The track; its children are buttons or links carrying `SEGMENT`. */
export function Segmented({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("flex gap-0.5 rounded-md bg-surface-2 p-0.5", className)}
    >
      {children}
    </div>
  );
}
