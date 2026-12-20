/**
 * The one search box. It opens pasted forum links here, jumps to `#743` in the
 * rules answers, offers matching filters, and searches full text otherwise.
 */
import { useQuery } from "@tanstack/react-query";
import { useRouteContext, useRouter, useRouterState } from "@tanstack/react-router";
import { CornerDownLeft, MessagesSquare, Search, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { articlesOf } from "../articles/model.ts";
import { officialPath } from "../lib/official.ts";
import { FACET_ICONS } from "./facets.tsx";
import { FACET_NAMES, parseQuery, suggest, termsOf } from "./omni.ts";

interface Choice {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly note?: string | number;
  readonly href: string;
}

export function Omnibox() {
  const { q } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const { pathname, search } = useRouterState({ select: (s) => s.location });
  const current = pathname === "/search" && "q" in search ? (search.q ?? "") : "";
  const [text, setText] = useState(current);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const { data: entries } = useQuery({ ...q.articleIndex(), enabled: open });
  const { data: rules } = useQuery({ ...q.ruleOverview(), enabled: open });
  const terms = useMemo(() => (entries ? termsOf(articlesOf(entries)) : []), [entries]);

  useEffect(() => setText(current), [current]);
  useEffect(() => {
    const focus = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as Element).closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener("keydown", focus);
    return () => document.removeEventListener("keydown", focus);
  }, []);

  const choices = useMemo((): Choice[] => {
    const query = text.trim();
    if (!query) return [];
    const path = officialPath(query);
    if (path)
      return [{ key: path, icon: CornerDownLeft, label: "在本站打开", note: path, href: path }];

    const { facet } = parseQuery(query);
    const filters = suggest(terms, query).map((term): Choice => ({
      key: `${term.facet}/${term.value}`,
      icon: FACET_ICONS[term.facet],
      label: String(term.value),
      note: `${FACET_NAMES[term.facet]} · ${term.count}`,
      href: router.buildLocation({ to: "/article", search: { [term.facet]: term.value } }).href,
    }));
    if (facet) return filters;

    const number = /^#(\d{1,5})$/.exec(query)?.[1];
    const season = rules?.seasons[0]?.season;
    const scope = pathname.startsWith("/kb") ? "kb" : "scope" in search ? search.scope : "all";
    const article: Choice = {
      key: "search",
      icon: Search,
      label: scope === "kb" ? "搜索知识库" : "搜索文章",
      note: query,
      href: router.buildLocation({ to: "/search", search: { q: query, scope } }).href,
    };
    const answers: Choice = {
      key: "rules",
      icon: MessagesSquare,
      label: "搜索规则答疑",
      note: query,
      href: router.buildLocation({ to: "/rules", search: { q: query } }).href,
    };
    if (number && season) {
      const href = `/rules/${season}/${number}`;
      return [{ key: href, icon: MessagesSquare, label: "规则答疑", note: `#${number}`, href }];
    }
    // On the rules page a search means the rules.
    const [first, last] = pathname.startsWith("/rules") ? [answers, article] : [article, answers];
    return [first, ...filters, last];
  }, [text, terms, rules, router, pathname, search]);

  function go(href: string) {
    setOpen(false);
    setText(pathname === "/search" ? current : "");
    input.current?.blur();
    router.history.push(href);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return; // Enter is confirming pinyin
    if (event.key === "Escape") input.current?.blur();
    if (event.key === "Enter" && choices[active]) go(choices[active].href);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && choices.length > 0) {
      event.preventDefault();
      setActive((active + step + choices.length) % choices.length);
    }
  }

  const showing = open && choices.length > 0;
  return (
    <div className="relative max-w-[640px] flex-1" role="search">
      <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="搜索，或粘贴官方论坛链接"
        aria-expanded={showing}
        aria-controls={list}
        aria-activedescendant={showing ? `${list}-${active}` : undefined}
        autoComplete="off"
        className="h-9 w-full rounded-md border bg-paper pr-9 pl-9 text-base outline-none placeholder:text-muted-foreground focus:border-accent focus:bg-surface md:text-sm"
        placeholder="搜索，或粘贴官方论坛链接"
        value={text}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onPaste={(event) => {
          const path = officialPath(event.clipboardData.getData("text"));
          if (!path) return;
          event.preventDefault();
          go(path);
        }}
        onKeyDown={onKeyDown}
      />
      <kbd className="pointer-events-none absolute top-2 right-2 rounded-[4px] border px-1.5 font-body text-xs text-muted-foreground max-lg:hidden">
        /
      </kbd>
      <ul
        id={list}
        role="listbox"
        aria-label="搜索建议"
        hidden={!showing}
        className="absolute inset-x-0 top-11 z-50 m-0 list-none rounded-md border bg-surface p-1 shadow-lg"
      >
        {choices.map(({ key, icon: Icon, label, note, href }, index) => (
          <li
            key={key}
            id={`${list}-${index}`}
            role="option"
            aria-selected={index === active}
            className="flex cursor-pointer items-center gap-2.5 rounded-[4px] px-2.5 py-1.5 aria-selected:bg-surface-2"
            onMouseMove={() => setActive(index)}
            // Keeps focus in the box, so its blur does not close the list first.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => go(href)}
          >
            <Icon className="size-4 flex-none text-muted-foreground" />
            <span className="flex-none">{label}</span>
            <span className="min-w-0 truncate text-[13px] text-muted-foreground">{note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
