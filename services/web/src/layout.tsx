/** The page furniture every screen repeats: brand, header, title, lede, empty state, card, action row. */
import { cn } from "@herkules/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";

export function Eyebrow({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn(
        "mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}

export function PageTitle({ className, ...props }: ComponentProps<"h1">) {
  return <h1 className={cn("mb-2 text-xl font-semibold tracking-tight", className)} {...props} />;
}

/** A title row with actions on the right, as in the AI portal. */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function SectionTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("mt-8 mb-3 text-base font-semibold", className)} {...props} />;
}

export function Lede({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("mb-5 max-w-3xl text-muted-foreground", className)} {...props} />;
}

export function Empty({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("py-6 text-muted-foreground", className)} {...props} />;
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return <Empty>{label}…</Empty>;
}

/** The mark and name, linking home. */
export function Brand({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn("flex items-center gap-2 font-semibold text-foreground", className)}>
      <span className="grid size-6 place-items-center rounded bg-primary text-[11px] font-bold text-primary-foreground">
        H
      </span>
      Herkules
    </Link>
  );
}

/** A card centred in the viewport, under the brand (login, consent). */
export function CenteredCard({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-8">
      <div
        className={cn("w-full max-w-sm rounded-lg border border-line bg-surface p-6", className)}
        {...props}
      >
        <Brand className="mb-5" />
        {children}
      </div>
    </div>
  );
}

export function Actions({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mt-5 flex flex-wrap gap-2", className)} {...props} />;
}

export function Sub({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("text-xs text-muted-foreground", className)} {...props} />;
}
