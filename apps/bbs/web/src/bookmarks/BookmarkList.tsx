/** Rows of bookmarks, on the member's own page and on a profile. */
import { useSuspenseQueries } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import { BookMarked, MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";

import type { PublicBookmark } from "../../../src/bookmarks.ts";
import { Byline, LIST } from "../articles/ArticleRow.tsx";
import { formatDate } from "../lib/format.ts";
import { imagePath } from "../lib/images.ts";
import { chinese } from "../lib/title.ts";
import { resolve, titleSources, type Resolved, type Sources, type Target } from "./model.ts";

/** The titles behind `items`. The route loaders have fetched them already. */
export function useSources(items: readonly Target[]): Sources {
  const { q } = useRouteContext({ from: "__root__" });
  const { articles, documents, seasons } = titleSources(items);
  const indexes = articles ? [q.articleIndex()] : [];
  const catalogs = documents ? [q.resourceCatalog()] : [];
  const [index] = useSuspenseQueries({ queries: indexes });
  const [catalog] = useSuspenseQueries({ queries: catalogs });
  const answers = useSuspenseQueries({ queries: seasons.map((season) => q.ruleSeason(season)) });
  return {
    index: index?.data ?? [],
    catalog: catalog?.data,
    rules: new Map(seasons.map((s, i) => [s, answers[i]!.data])),
  };
}

const TITLE = "text-ink after:absolute after:inset-0";
const KINDS = { article: "文章", document: "官方资料", rule: "规则答疑" };

function Title({ item, found }: { item: Target; found: Resolved }) {
  switch (found.kind) {
    case "article":
      return (
        <Link className={TITLE} to="/article/$id" params={{ id: item.target }}>
          {found.title}
        </Link>
      );
    case "document":
      return (
        <Link className={TITLE} to="/wiki/20204847/$id" params={{ id: item.target }}>
          {chinese(found.title)}
        </Link>
      );
    case "rule": {
      const { season, number } = found.rule;
      return (
        <Link className={TITLE} to="/rules/$season/$number" params={{ season, number }}>
          {found.title}
        </Link>
      );
    }
    case "gone":
      return (
        <span className="text-muted-foreground">
          本站已没有这份内容：{KINDS[item.kind]} {item.target}
        </span>
      );
  }
}

function Source({ found }: { found: Resolved }) {
  if (found.kind === "article") return <Byline inline article={found.article} />;
  if (found.kind === "gone") return null;
  const Icon = found.kind === "rule" ? MessagesSquare : BookMarked;
  return (
    <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
      <Icon className="size-3.5 flex-none text-muted-foreground" />
      {found.kind === "rule"
        ? `${KINDS.rule} ${found.rule.season} #${found.rule.number}`
        : KINDS.document}
    </div>
  );
}

export function BookmarkList<T extends PublicBookmark & { note?: string }>({
  items,
  sources,
  groupNames,
  action,
}: {
  items: readonly T[];
  sources: Sources;
  /** Named after the date when given. */
  groupNames?: ReadonlyMap<string, string> | undefined;
  action?: (item: T) => ReactNode;
}) {
  if (items.length === 0) return <p className="py-2 text-muted-foreground">还没有收藏</p>;
  return (
    <div className={LIST}>
      {items.map((item) => {
        const found = resolve(item, sources);
        const cover = found.kind === "article" && found.article.cover;
        const at = found.kind === "gone" ? undefined : found.at;
        const names = item.groups.flatMap((id) => groupNames?.get(id) ?? []);
        return (
          <article
            key={`${item.kind}/${item.target}`}
            className="relative flex gap-4 border-t border-line-2 px-4 py-3 first:border-t-0 hover:bg-surface-2/60"
          >
            <div className="min-w-0 flex-1">
              <Source found={found} />
              <h3 className="mt-0.5 line-clamp-2 text-[15px] leading-snug font-medium">
                <Title item={item} found={found} />
              </h3>
              <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted-foreground empty:hidden">
                {at && <time dateTime={at}>{formatDate(at)}</time>}
                {names.map((name) => (
                  <span key={name}>{name}</span>
                ))}
              </p>
              {item.note && (
                <p className="mt-1.5 border-l-2 pl-2.5 text-[13px] break-words text-ink-2">
                  {item.note}
                </p>
              )}
            </div>
            {cover && (
              <img
                className="h-[60px] w-24 flex-none rounded-md border bg-white object-cover"
                src={imagePath(cover, 480)}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={(event) => (event.currentTarget.hidden = true)}
              />
            )}
            {action && <div className="relative z-10 -mt-1 -mr-2">{action(item)}</div>}
          </article>
        );
      })}
    </div>
  );
}
