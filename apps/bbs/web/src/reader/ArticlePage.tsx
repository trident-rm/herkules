import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";

import type { ArticleDTO } from "../../../src/api/dto.ts";
import { Byline, fromSummary } from "../articles/ArticleRow.tsx";
import { BookmarkButton } from "../bookmarks/BookmarkButton.tsx";
import { articlesOf, type Article } from "../articles/model.ts";
import { hasContent } from "../lib/ai.ts";
import { formatCount, formatDate } from "../lib/format.ts";
import { FORUM } from "../lib/official.ts";
import { articleRoute } from "../routes.tsx";
import { CHIP, Typed } from "../shell/facets.tsx";
import { NotFound } from "../shell/NotFound.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { AiOverview } from "./AiOverview.tsx";
import { KbPanel } from "./KbPanel.tsx";
import { Lightbox } from "./Lightbox.tsx";
import { Prose } from "./Prose.tsx";
import { prepareProse, type Heading } from "./prose.ts";
import "./reader.css";
import { Resources } from "./Resources.tsx";
import { Toc, useActiveHeading } from "./Toc.tsx";

/** A stable empty array: `useActiveHeading`'s effect keys off identity. */
const NO_HEADINGS: readonly Heading[] = [];
const MORE = 5;

export function ArticlePage() {
  const { id } = articleRoute.useParams();
  const { q } = articleRoute.useRouteContext();
  const { data: article } = useSuspenseQuery(q.article(id)); // the loader already ensured it
  // The server injects `title`, not `titleParts.topic`; the same string here
  // keeps the first paint's <title> from flickering.
  usePageTitle(article?.title ?? null);
  if (!article) {
    return <NotFound title="本站没有收录这篇文章" official={`${FORUM}/article/${id}`} />;
  }
  return <Reader key={id} id={id} article={article} />;
}

function Reader({ id, article }: { id: string; article: ArticleDTO }) {
  const { q } = articleRoute.useRouteContext();
  const { tab } = articleRoute.useSearch();
  const { data: ai } = useQuery(q.ai(id)); // prefetched by the loader on real navigations
  const prose = useMemo(() => prepareProse(article), [article]);
  const summary = useMemo(() => fromSummary(article), [article]);
  const overview = ai?.status === "ready" && ai.overview ? ai : null;
  const reading = tab !== "ai";

  const headings = reading ? prose.headings : NO_HEADINGS;
  const activeId = useActiveHeading(headings);
  const [image, setImage] = useState<{
    src: string;
    alt: string;
    original?: string | undefined;
  } | null>(null);
  const onImage = useCallback(
    (src: string, alt: string, original?: string) => setImage({ src, alt, original }),
    [],
  );

  return (
    <div className="screen grid grid-cols-1 items-start gap-x-12 gap-y-8 [--measure:1160px] xl:grid-cols-[minmax(0,760px)_minmax(0,280px)]">
      <article className="min-w-0">
        <div className="flex items-start justify-between gap-4">
          <h1 className="min-w-0 text-[26px] leading-snug font-semibold">{summary.title}</h1>
          <BookmarkButton text kind="article" target={id} className="mt-0.5" />
        </div>
        {prose.deck && prose.deck !== summary.title && (
          <p className="mt-1 text-base text-ink-2">{prose.deck}</p>
        )}
        <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground">
          <Byline article={summary} />
          {summary.school && article.author && <span>{article.author}</span>}
          <time dateTime={summary.at}>{formatDate(summary.at)}</time>
          {article.bodyChars > 0 && <span>{formatCount(article.bodyChars, "字")}</span>}
          <a
            className="inline-flex items-center gap-1"
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            官方原帖 <ExternalLink className="size-3" />
          </a>
        </div>
        <Topics article={summary} />

        <div className="mt-5 mb-6 flex gap-5 border-b">
          <Tab on={reading} tab={undefined}>
            正文
          </Tab>
          {(overview || !reading) && (
            <Tab on={!reading} tab="ai">
              AI 概览
            </Tab>
          )}
        </div>

        {reading ? (
          <>
            {headings.length >= 2 && (
              <details className="mb-6 rounded-md border bg-surface px-3 py-2 xl:hidden">
                <summary className="cursor-pointer text-[13px] font-medium">目录</summary>
                <div className="mt-2">
                  <Toc headings={headings} activeId={activeId} />
                </div>
              </details>
            )}
            <Prose html={prose.html} onImage={onImage} />
          </>
        ) : ai ? (
          <div className="grid gap-6">
            <AiOverview ai={ai} />
            {ai.kb && hasContent(ai.kb) && <KbPanel kb={ai.kb} />}
          </div>
        ) : (
          ai === null && <p className="text-muted-foreground">这篇文章还没有 AI 概览。</p>
        )}
        <Lightbox
          src={image?.src ?? null}
          alt={image?.alt ?? ""}
          original={image?.original}
          onClose={() => setImage(null)}
        />
      </article>

      <aside className="grid min-w-0 grid-cols-1 gap-7 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:[scrollbar-width:thin]">
        {article.links.length > 0 && (
          <Rail title="下载与链接">
            <Resources links={article.links} />
          </Rail>
        )}
        {headings.length >= 2 && (
          <Rail title="目录" className="max-xl:hidden">
            <Toc headings={headings} activeId={activeId} />
          </Rail>
        )}
        <SameSchool article={summary} />
      </aside>
    </div>
  );
}

function Tab({ on, tab, children }: { on: boolean; tab: "ai" | undefined; children: ReactNode }) {
  return (
    <Link
      to="."
      search={{ tab }}
      replace
      resetScroll={false}
      className="-mb-px border-b-2 border-transparent py-2 text-muted-foreground hover:text-ink data-on:border-accent data-on:font-medium data-on:text-ink"
      activeOptions={{ exact: true }}
      aria-current={on ? "true" : undefined}
      data-on={on || undefined}
    >
      {children}
    </Link>
  );
}

/** Each 方向 with its 兵种 and 类型; every part opens the list it names. */
function Topics({ article }: { article: Article }) {
  const fields = [...new Set(article.topics.map((topic) => topic.field))];
  const link = `${CHIP} hover:text-accent`;
  return (
    <div className="mt-3 flex flex-wrap gap-1">
      {article.year && (
        <Link className={link} to="/article" search={{ season: article.year }}>
          <Typed facet="season">{article.year}</Typed>
        </Link>
      )}
      {fields.map((field) => (
        <Fragment key={field}>
          <Link className={link} to="/article" search={{ field }}>
            <Typed facet="field">{field}</Typed>
          </Link>
          {article.topics
            .filter((topic) => topic.field === field && (topic.robot ?? topic.kind))
            .map(({ robot, kind }) => (
              <Link
                key={robot ?? kind}
                className={link}
                to="/article"
                search={{ field, robot, kind }}
              >
                <Typed facet={robot ? "robot" : "kind"}>{robot ?? kind}</Typed>
              </Link>
            ))}
        </Fragment>
      ))}
    </div>
  );
}

function Rail({
  title,
  className,
  children,
}: {
  title: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className}>
      <h2 className="mb-2 text-[13px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function SameSchool({ article }: { article: Article }) {
  const { q } = articleRoute.useRouteContext();
  const { data } = useQuery({ ...q.articleIndex(), enabled: article.school !== null });
  const others = articlesOf(data ?? []).filter(
    (other) => other.school === article.school && other.id !== article.id,
  );
  if (!article.school || others.length === 0) return null;
  return (
    <Rail
      title={
        <Link className="text-ink" to="/article" search={{ school: article.school }}>
          {article.school} {others.length + 1}
        </Link>
      }
    >
      <ul className="m-0 grid list-none gap-2 p-0 text-[13px]">
        {others.slice(0, MORE).map((other) => (
          <li key={other.id}>
            <Link
              className="line-clamp-2 text-ink-2 hover:text-accent"
              to="/article/$id"
              params={{ id: other.id }}
            >
              {other.title}
            </Link>
          </li>
        ))}
      </ul>
    </Rail>
  );
}
