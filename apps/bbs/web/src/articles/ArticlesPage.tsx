import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { articlesRoute } from "../routes.tsx";
import { FACET_ICONS, FacetBar } from "../shell/facets.tsx";
import { LoadMore } from "../shell/LoadMore.tsx";
import { FACET_NAMES } from "../shell/omni.ts";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { ArticleRow, LIST } from "./ArticleRow.tsx";
import { articlesOf, FACETS, filterKey, matches, options } from "./model.ts";

const PAGE = 40;

export function ArticlesPage() {
  const filter = articlesRoute.useSearch();
  const { q } = articlesRoute.useRouteContext();
  const { data } = useSuspenseQuery(q.articleIndex());
  const navigate = useNavigate();
  usePageTitle("文章");

  const articles = articlesOf(data);
  const found = articles.filter((article) => matches(article, filter));
  const key = filterKey(filter);

  return (
    <div className="screen">
      <div className="mb-3 flex items-baseline gap-3">
        <h1 className="screen-title">文章</h1>
        <span className="text-muted-foreground">{found.length}</span>
      </div>
      <FacetBar
        groups={FACETS.map((facet) => ({
          key: facet,
          label: FACET_NAMES[facet],
          icon: FACET_ICONS[facet],
          value: filter[facet],
          options: options(articles, filter, facet),
        }))}
        onChange={(facet, value) =>
          void navigate({ to: "/article", search: { ...filter, [facet]: value } })
        }
      />
      {found.length === 0 ? (
        <p className="py-6 text-muted-foreground">没有匹配的文章</p>
      ) : (
        <Rows key={key} articles={found} />
      )}
    </div>
  );
}

/** Keyed by the filter, so a new filter starts from the top again. */
function Rows({ articles }: { articles: ReturnType<typeof articlesOf> }) {
  const [shown, setShown] = useState(PAGE);
  const onMore = useCallback(() => setShown((n) => n + PAGE), []);
  return (
    <>
      <div className={LIST}>
        {articles.slice(0, shown).map((article) => (
          <ArticleRow key={article.id} article={article} />
        ))}
      </div>
      {shown < articles.length && <LoadMore onMore={onMore} />}
    </>
  );
}
