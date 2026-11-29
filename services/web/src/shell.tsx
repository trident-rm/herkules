/**
 * The sidebar frame every screen sits in, the public landing page included,
 * so everything below Home is conditional on a session. The same frame as the
 * AI portal: navigation, an admin group, the theme switch and the account.
 */
import { Avatar, AvatarFallback, AvatarImage } from "@herkules/ui/components/avatar";
import { Button } from "@herkules/ui/components/button";
import { cn } from "@herkules/ui/lib/utils";
import { ThemeSwitch } from "@herkules/ui/theme-switch";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  History,
  House,
  KeyRound,
  ListChecks,
  LogOut,
  Menu,
  Settings,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { Session } from "./api.ts";
import { Brand } from "./layout.tsx";
import { useSession } from "./session.tsx";

interface NavItem {
  to: "/" | "/settings" | "/dev-token" | "/admin" | "/admin/allowlist" | "/admin/audit";
  label: string;
  icon: LucideIcon;
}

const HOME: NavItem = { to: "/", label: "Home", icon: House };
const MEMBER: NavItem[] = [
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/dev-token", label: "Dev token", icon: KeyRound },
];
const ADMIN: NavItem[] = [
  { to: "/admin", label: "Members", icon: Users },
  { to: "/admin/allowlist", label: "Allowlist", icon: ListChecks },
  { to: "/admin/audit", label: "Audit", icon: History },
];

export function Shell() {
  const { session, isAdmin } = useSession();
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => setOpen(false), [path]);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[220px_minmax(0,1fr)]">
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-surface px-3 md:hidden">
        <Button variant="ghost" size="icon" aria-label="Menu" onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
        </Button>
        <Brand />
      </header>
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[220px] flex-col border-r border-line bg-surface transition-transform md:sticky md:top-0 md:h-dvh md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="hidden h-12 items-center px-4 md:flex">
          <Brand />
        </div>
        <nav className="flex-1 overflow-y-auto px-2 py-2" aria-label="Main">
          <NavGroup items={session ? [HOME, ...MEMBER] : [HOME]} />
          {isAdmin && (
            <>
              <p className="mt-5 mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                Admin
              </p>
              <NavGroup items={ADMIN} />
            </>
          )}
        </nav>
        <div className="border-t border-line-2 p-2">
          <ThemeSwitch className="mb-1 px-1" />
          {session ? (
            <Account session={session} />
          ) : (
            // `undefined` is the session query still in flight: render nothing rather
            // than flashing "Sign in" at somebody who turns out to be signed in.
            session === null && (
              <Button size="sm" className="w-full" asChild>
                <Link to="/login" search={{ next: path }}>
                  Sign in
                </Link>
              </Button>
            )
          )}
        </div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setOpen(false)} />
      )}
      <main className="min-w-0 px-4 py-5 md:px-6">
        <Outlet />
      </main>
    </div>
  );
}

function NavGroup({ items }: { items: NavItem[] }) {
  return (
    <ul className="m-0 grid list-none gap-0.5 p-0">
      {items.map(({ to, label, icon: Icon }) => (
        <li key={to}>
          <Link
            to={to}
            activeOptions={{ exact: to === "/" || to === "/admin", includeSearch: false }}
            className="flex h-8 items-center gap-2.5 rounded-md px-2 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            activeProps={{ className: "bg-surface-2 font-medium !text-foreground" }}
          >
            <Icon className="size-4" />
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Account({ session }: { session: Session }) {
  const { api, refresh } = useSession();
  async function signOut() {
    await api.signOut();
    await refresh();
    location.assign("/login");
  }
  const { name, image } = session.user;
  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1.5">
      <Avatar size="sm">
        <AvatarImage src={image ?? undefined} alt="" />
        <AvatarFallback>{name.slice(0, 1)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      <button
        type="button"
        aria-label="Sign out"
        title="Sign out"
        onClick={signOut}
        className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
      >
        <LogOut className="size-3.5" />
      </button>
    </div>
  );
}
