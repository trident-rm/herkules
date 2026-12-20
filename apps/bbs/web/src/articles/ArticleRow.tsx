/**
 * One article in a list. Who wrote it sits in its own column, so a page of rows
 * can be scanned by school; in a narrow list that column moves above the title.
 */
import { Link } from "@tanstack/react-router";
import { BadgeCheck, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import type { ArticleSummaryDTO } from "../../../src/api/dto.ts";
import { formatDate } from "../lib/format.ts";
import { cleanExcerpt } from "../lib/title.ts";
import { CHIP, FACET_ICONS, Typed } from "../shell/facets.tsx";
import type { Article } from "./model.ts";
import { toArticle } from "./model.ts";

/** A search hit in the index's shape, so both lists share one row. */
export function fromSummary(hit: ArticleSummaryDTO): Article {
  return toArticle({
    id: hit.sourceArticleId,
    title: hit.titleParts.topic,
    season: hit.titleParts.season,
    team: hit.titleParts.team,
    author: hit.author,
    at: hit.publishedAt ?? hit.discoveredAt,
    tags: hit.tags,
    summary: hit.tldr ?? hit.excerpt ?? hit.introduction,
  });
}

/** Robots past this many collapse into `+n`. */
const ROBOTS = 4;
const unique = (values: (string | undefined)[]) =>
  [...new Set(values)].filter((value) => value !== undefined);

/** Who published it: the school and its team, the organisers, or the account name. */
export function Byline({ article }: { article: Article }) {
  const { school, squad, official, author } = article;
  const Icon = official ? BadgeCheck : school || squad ? FACET_ICONS.school : UserRound;
  const name = official ? author : (school ?? squad ?? author);
  return (
    <div className="flex min-w-0 gap-1.5 text-[13px] @max-[640px]:items-baseline">
      <Icon
        className={`mt-[3px] size-3.5 flex-none ${official ? "text-accent" : "text-muted-foreground"}`}
        aria-label={official ? "官方" : undefined}
      />
      <div className="min-w-0 @max-[640px]:flex @max-[640px]:gap-1.5">
        <div className="truncate font-medium text-ink-2">{name}</div>
        {school && squad && !official && (
          <div className="truncate text-muted-foreground">{squad}</div>
        )}
      </div>
    </div>
  );
}

/** The row's content with no router in it, so `renderToString` can smoke it. */
export function ArticleRowBody({
  article,
  headline,
  children,
}: {
  article: Article;
  headline?: ReactNode;
  children?: ReactNode;
}) {
  const summary = cleanExcerpt(article.summary);
  const robots = unique(article.topics.map((topic) => topic.robot));
  return (
    <article className="relative grid gap-x-5 gap-y-1 border-t border-line-2 px-4 py-3 [contain-intrinsic-size:auto_92px] [content-visibility:auto] first:border-t-0 hover:bg-surface-2/60 @min-[640px]:grid-cols-[150px_minmax(0,1fr)_auto]">
      <Byline article={article} />
      <div className="min-w-0">
        <h3 className="text-[15px] leading-snug font-medium">{headline ?? article.title}</h3>
        {children ??
          (summary && (
            <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-ink-2">{summary}</p>
          ))}
        <div className="mt-1.5 flex flex-wrap gap-1 empty:hidden">
          {article.year && (
            <span className={CHIP}>
              <Typed facet="season">{article.year}</Typed>
            </span>
          )}
          {unique(article.topics.map((topic) => topic.field)).map((field) => (
            <span className={CHIP} key={field}>
              <Typed facet="field">{field}</Typed>
            </span>
          ))}
          {robots.slice(0, ROBOTS).map((robot) => (
            <span className={CHIP} key={robot}>
              <Typed facet="robot">{robot}</Typed>
            </span>
          ))}
          {robots.length > ROBOTS && (
            <span className={CHIP} title={robots.slice(ROBOTS).join("、")}>
              +{robots.length - ROBOTS}
            </span>
          )}
        </div>
      </div>
      <time
        className="text-[13px] whitespace-nowrap text-muted-foreground @max-[640px]:absolute @max-[640px]:top-3 @max-[640px]:right-4"
        dateTime={article.at}
      >
        {formatDate(article.at)}
      </time>
    </article>
  );
}

export function ArticleRow({ article, children }: { article: Article; children?: ReactNode }) {
  return (
    <ArticleRowBody
      article={article}
      headline={
        // The stretched ::after makes the whole row the link's target.
        <Link
          className="text-ink after:absolute after:inset-0"
          to="/article/$id"
          params={{ id: article.id }}
        >
          {article.title}
        </Link>
      }
    >
      {children}
    </ArticleRowBody>
  );
}

/** The card every list of rows sits in. */
export const LIST = "@container overflow-hidden rounded-lg border bg-surface";
