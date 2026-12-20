/**
 * The shell: sidebar (sections, the current section's tree, account) and a top
 * bar with the search box. It never touches `document.title` — screens own that
 * through `usePageTitle`, so the server-injected <title> survives first paint.
 */
import { Button } from "@herkules/ui/components/button";
import { cn } from "@herkules/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useRouteContext, useRouterState } from "@tanstack/react-router";
import {
  BookMarked,
  Bookmark,
  FileText,
  House,
  Library,
  Menu,
  MessagesSquare,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { AccountChip } from "./AccountChip.tsx";
import { Omnibox } from "./Omnibox.tsx";
import { SectionTree } from "./SectionTree.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

const NAV: {
  to: "/" | "/article" | "/wiki/20204847" | "/rules" | "/kb" | "/bookmarks";
  label: string;
  icon: LucideIcon;
}[] = [
  { to: "/", label: "首页", icon: House },
  { to: "/article", label: "文章", icon: FileText },
  { to: "/wiki/20204847", label: "官方资料", icon: BookMarked },
  { to: "/rules", label: "规则答疑", icon: MessagesSquare },
  { to: "/kb", label: "知识库", icon: Library },
];
const OWN: typeof NAV = [{ to: "/bookmarks", label: "我的收藏", icon: Bookmark }];

export function App() {
  const [open, setOpen] = useState(false);
  const { pathname, href } = useRouterState({ select: (s) => s.location });
  useEffect(() => setOpen(false), [href]);
  const { q } = useRouteContext({ from: "__root__" });
  const { data } = useQuery(q.viewer());

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r bg-surface transition-[translate,visibility] lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:w-auto lg:translate-x-0",
          !open && "-translate-x-full max-lg:invisible",
        )}
      >
        <Link
          to="/"
          className="flex h-14 flex-none items-center gap-2.5 px-4 text-[15px] font-semibold text-ink"
        >
          <span className="grid size-6 place-items-center rounded-md bg-accent text-[11px] text-accent-ink">
            RM
          </span>
          RM 文库
        </Link>
        <nav className="px-2" aria-label="站点导航">
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {[...NAV, ...(data?.viewer ? OWN : [])].map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  activeOptions={{ exact: to === "/", includeSearch: false }}
                  className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-muted-foreground hover:bg-surface-2 hover:text-ink"
                  activeProps={{ className: "bg-surface-2 font-medium !text-ink" }}
                >
                  <Icon className="size-4" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav
          className="mt-3 min-h-0 flex-1 overflow-y-auto border-t px-2 py-3 [scrollbar-width:thin]"
          aria-label="分类"
        >
          <SectionTree path={pathname} />
        </nav>
        <div className="flex flex-none items-center gap-3 border-t px-3 py-2.5 text-[13px] [&_a]:text-muted-foreground [&_a:hover]:text-ink">
          <AccountChip />
          <span className="ml-auto flex items-center gap-3">
            <Link to="/status">状态</Link>
            <Link to="/about">关于</Link>
            <ThemeToggle />
          </span>
        </div>
      </aside>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-surface px-3 lg:px-7">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="菜单"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </Button>
          <Omnibox />
        </header>
        <main>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
