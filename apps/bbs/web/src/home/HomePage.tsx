/** `/`: what changed lately, across the four sections. */
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { ResourceNode } from "../../../src/library/resources.ts";
import { ArticleRow, LIST } from "../articles/ArticleRow.tsx";
import { articlesOf } from "../articles/model.ts";
import { formatDate } from "../lib/format.ts";
import { chinese } from "../lib/title.ts";
import { homeRoute } from "../routes.tsx";
import { gist } from "../rules/model.ts";
import { usePageTitle } from "../shell/usePageTitle.ts";

/** The catalog's 比赛规则 branch. */
const RULEBOOKS = "804039";
const ITEM =
  "block border-t border-line-2 px-4 py-2.5 text-ink first:border-t-0 hover:bg-surface-2/60";

function Section({
  title,
  more,
  children,
}: {
  title: string;
  more: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <span className="text-[13px]">{more}</span>
      </div>
      {children}
    </section>
  );
}

export function HomePage() {
  const { q } = homeRoute.useRouteContext();
  const { data: entries } = useSuspenseQuery(q.articleIndex());
  const { data: catalog } = useSuspenseQuery(q.resourceCatalog());
  const { data: rules } = useSuspenseQuery(q.ruleOverview());
  usePageTitle(null);

  const articles = articlesOf(entries);
  const notices = articles.filter((article) => article.official).slice(0, 6);
  const latest = articles.filter((article) => !article.official).slice(0, 10);
  const changed = ({ id }: ResourceNode) => catalog.updatedAt[id] ?? "";
  const documents = (catalog.tree.find((node) => node.id === RULEBOOKS)?.children ?? [])
    .filter((node) => node.children.length === 0 && changed(node))
    .sort((a, b) => changed(b).localeCompare(changed(a)));

  return (
    <div className="screen">
      <h1 className="sr-only">RM 文库</h1>
      {documents.length > 0 && (
        <div className="mb-7 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {documents.map((node) => (
            <Link
              key={node.id}
              to="/wiki/20204847/$id"
              params={{ id: node.id }}
              className="rounded-lg border bg-surface px-4 py-3 text-ink hover:border-ink-2"
            >
              <div className="font-medium">{chinese(node.title)}</div>
              <div className="mt-0.5 text-[13px] text-muted-foreground">
                {formatDate(changed(node))} 更新
              </div>
            </Link>
          ))}
        </div>
      )}
      <div className="grid items-start gap-7 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Section title="最新文章" more={<Link to="/article">全部 {articles.length}</Link>}>
          <div className={LIST}>
            {latest.map((article) => (
              <ArticleRow key={article.id} article={article} />
            ))}
          </div>
        </Section>
        <div className="grid gap-7">
          {rules.latest.length > 0 && (
            <Section
              title="最新答疑"
              more={<Link to="/rules">全部 {rules.seasons[0]?.count}</Link>}
            >
              <div className={LIST}>
                {rules.latest.map((rule) => (
                  <Link
                    key={rule.id}
                    className={ITEM}
                    to="/rules/$season/$number"
                    params={{ season: rule.season, number: rule.number }}
                  >
                    <div className="line-clamp-2 text-[13px] text-muted-foreground">
                      #{rule.number} {gist(rule.question)}
                    </div>
                    <div className="mt-0.5 line-clamp-2 font-medium">{rule.answer}</div>
                  </Link>
                ))}
              </div>
            </Section>
          )}
          {notices.length > 0 && (
            <Section
              title="官方公告"
              more={
                <Link to="/article" search={{ field: "官方信息" }}>
                  全部
                </Link>
              }
            >
              <div className={LIST}>
                {notices.map((article) => (
                  <Link
                    key={article.id}
                    className={ITEM}
                    to="/article/$id"
                    params={{ id: article.id }}
                  >
                    <div className="line-clamp-2">{article.title}</div>
                    <div className="mt-0.5 text-[13px] text-muted-foreground">
                      {formatDate(article.at)}
                    </div>
                  </Link>
                ))}
              </div>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
