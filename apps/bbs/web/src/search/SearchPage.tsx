import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";

import { ArticleRow, fromSummary, LIST } from "../articles/ArticleRow.tsx";
import { searchRoute } from "../routes.tsx";
import { LoadMore } from "../shell/LoadMore.tsx";
import { Segmented, SEGMENT } from "../shell/Segmented.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { Snippet } from "./Snippet.tsx";
import { trimSegments } from "./snippet.ts";

const SCOPES = [
  { value: "all", label: "全文", title: "搜索正文、简介与作者" },
  { value: "title", label: "标题", title: "只搜索标题" },
  { value: "kb", label: "知识库", title: "搜索 AI 提取的型号、参数、取舍与踩坑" },
] as const;

/** `/search`: ranked hits. The query box is the top bar's. */
export function SearchPage() {
  const search = searchRoute.useSearch();
  const { q } = searchRoute.useRouteContext();
  const results = useSuspenseInfiniteQuery(q.search({ ...search, q: search.q ?? "" }));
  usePageTitle(`搜索：${search.q ?? ""}`);

  const { fetchNextPage } = results;
  const pages = results.data.pages;
  const items = useMemo(() => pages.flatMap((page) => page.items), [pages]);
  const onMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);

  return (
    <div className="screen">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="screen-title min-w-0 truncate">{search.q}</h1>
        <Segmented label="搜索范围">
          {SCOPES.map(({ value, label, title }) => (
            <Link
              key={value}
              to="/search"
              search={{ q: search.q, scope: value }}
              title={title}
              className={SEGMENT}
              activeOptions={{ exact: true }}
              aria-current={search.scope === value ? "true" : undefined}
              data-on={search.scope === value || undefined}
            >
              {label}
            </Link>
          ))}
        </Segmented>
      </div>
      {items.length === 0 ? (
        <p className="py-6 text-muted-foreground">没有匹配的文章</p>
      ) : (
        <div className={LIST}>
          {items.map((hit) => (
            <ArticleRow key={hit.id} article={fromSummary(hit)}>
              {hit.snippet && <Snippet segments={trimSegments(hit.snippet)} />}
            </ArticleRow>
          ))}
        </div>
      )}
      {results.hasNextPage && (
        <LoadMore
          isFetching={results.isFetchingNextPage}
          failed={results.isFetchNextPageError}
          onMore={onMore}
        />
      )}
    </div>
  );
}
