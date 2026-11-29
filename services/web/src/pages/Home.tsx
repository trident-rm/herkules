/**
 * `/` — the platform's front door, and the one screen that renders without a
 * session. A greeting, then the services this origin hosts.
 */
import { Button } from "@herkules/ui/components/button";
import { Link } from "@tanstack/react-router";
import { Activity, ArrowUpRight, BookOpen, Bot, Gauge, Lock, type LucideIcon } from "lucide-react";

import { Lede, PageHeader } from "../layout.tsx";
import { useSession } from "../session.tsx";
import type { Service } from "../services.ts";
import { SERVICES, serviceHref } from "../services.ts";

const ICONS: Record<string, LucideIcon> = {
  ai: Bot,
  bbs: BookOpen,
  status: Activity,
  ops: Gauge,
};

export function HomePage() {
  const { session } = useSession();
  return (
    <>
      {/* `undefined` is the session query in flight: hold the row's height, show no name yet. */}
      <PageHeader
        title={session === undefined ? " " : session ? `Hello, ${session.user.name}` : "Herkules"}
      >
        {session === null && (
          <Button size="sm" asChild>
            <Link to="/login" search={{ next: "/" }}>
              Sign in
            </Link>
          </Button>
        )}
      </PageHeader>
      {session === null && (
        <Lede className="-mt-3">The team&rsquo;s identity layer and internal services.</Lede>
      )}
      <h2 className="mb-3 text-sm font-medium text-muted-foreground">Services</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {SERVICES.map((service) => (
          <ServiceCard
            key={service.id}
            service={service}
            locked={service.access === "member" && session === null}
          />
        ))}
      </div>
    </>
  );
}

const CARD = "relative flex h-full flex-col rounded-lg border border-line bg-surface p-4";

function ServiceCard({ service, locked }: { service: Service; locked: boolean }) {
  const href = serviceHref(service);

  if (!locked)
    return (
      <a
        href={href}
        className={`group ${CARD} text-foreground transition-colors hover:border-primary/60`}
      >
        <Body service={service} host={new URL(href).host} />
        <ArrowUpRight className="absolute top-4 right-4 size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
      </a>
    );

  /*
   * Blurred, not hidden: the card says the service exists and that a session
   * opens it. It is a signpost, NOT a boundary — the real gate is the target's
   * own sign-in, and anyone may type the hostname. The blurred copy is
   * aria-hidden so a screen reader is not read decoration; the overlay carries
   * the only link.
   */
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div aria-hidden className="pointer-events-none flex flex-1 flex-col blur-[3px] select-none">
        <Body service={service} host={new URL(href).host} />
      </div>
      <div className="absolute inset-0 grid place-items-center bg-surface/60">
        <Button variant="outline" size="sm" className="text-foreground" asChild>
          <Link to="/login" search={{ next: "/" }}>
            <Lock />
            Sign in to open {service.title}
          </Link>
        </Button>
      </div>
    </div>
  );
}

function Body({ service, host }: { service: Service; host: string }) {
  const Icon = ICONS[service.id] ?? ArrowUpRight;
  return (
    <>
      <div className="mb-3 flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-md bg-accent-soft text-primary">
          <Icon className="size-4" />
        </span>
        <span className="font-medium">{service.title}</span>
      </div>
      <p className="flex-1 text-sm text-muted-foreground">{service.blurb}</p>
      <p className="mt-3 font-mono text-xs text-muted-foreground">{host}</p>
    </>
  );
}
