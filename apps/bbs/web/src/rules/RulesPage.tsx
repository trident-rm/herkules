import { Button } from "@herkules/ui/components/button";
import { Input } from "@herkules/ui/components/input";
import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

import type { ResourceAttachment } from "../../../src/library/resources.ts";
import type { RuleAnswer } from "../../../src/library/rules.ts";
import { LoadMore } from "../feed/LoadMore.tsx";
import { EXACT } from "../feed/SearchBar.tsx";
import { formatDate } from "../lib/format.ts";
import { Lightbox } from "../reader/Lightbox.tsx";
import { rulesRoute } from "../routes.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";

const TITLE = "规则答疑";
const IMAGE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

type Image = { src: string; alt: string };

export function RulesPage() {
  const search = rulesRoute.useSearch();
  const { q } = rulesRoute.useRouteContext();
  const answers = useSuspenseInfiniteQuery(q.rules(search));
  const [image, setImage] = useState<Image | null>(null);
  usePageTitle(TITLE);

  const { fetchNextPage } = answers;
  const { seasons } = answers.data.pages[0]!;
  const items = useMemo(() => answers.data.pages.flatMap((page) => page.items), [answers.data]);
  const onMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const panels = new Map(seasons.map((season) => [season.season, season.url]));

  return (
    <div className="page py-10 [--measure:960px]">
      <h1 className="page-title mb-5">{TITLE}</h1>
      {seasons.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface p-5 text-ink-2">等待首次同步。</p>
      ) : (
        <>
          <RuleSearch value={search.q ?? ""} />
          <nav aria-label="赛季" className="mt-3 flex flex-wrap gap-1">
            {[undefined, ...seasons.map((season) => season.season)].map((season) => (
              <Button
                asChild
                key={season ?? "all"}
                variant="ghost"
                size="sm"
                className="aria-[current]:bg-accent aria-[current]:text-accent-ink"
              >
                <Link
                  to="/rules"
                  activeOptions={EXACT}
                  search={(s) => ({ ...s, season })}
                  aria-current={search.season === season ? "true" : undefined}
                >
                  {season ?? "全部"}
                </Link>
              </Button>
            ))}
          </nav>
          {items.length === 0 ? (
            <p className="py-6 text-muted-foreground">没有匹配的答疑</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {items.map((item) => (
                <li key={item.id}>
                  <Answer
                    item={item}
                    source={`${panels.get(item.season)}?applyId=${item.id}`}
                    onImage={setImage}
                  />
                </li>
              ))}
            </ul>
          )}
          <LoadMore
            hasNext={answers.hasNextPage}
            isFetching={answers.isFetchingNextPage}
            onMore={onMore}
          />
        </>
      )}
      <Lightbox src={image?.src ?? null} alt={image?.alt ?? ""} onClose={() => setImage(null)} />
    </div>
  );
}

function RuleSearch({ value }: { value: string }) {
  const navigate = useNavigate();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void navigate({ to: "/rules", search: (s) => ({ ...s, q: text.trim() || undefined }) });
  }

  return (
    <form className="flex gap-2" role="search" onSubmit={submit}>
      <Input
        type="search"
        name="q"
        className="h-11 bg-surface px-3.5"
        aria-label="搜索规则答疑"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="搜索：伸展尺寸、空中机器人、#743…"
        maxLength={200}
        autoComplete="off"
      />
      <Button type="submit" className="h-11">
        搜索
      </Button>
    </form>
  );
}

export function Answer({
  item,
  source,
  onImage,
}: {
  item: RuleAnswer;
  source: string;
  onImage: (image: Image) => void;
}) {
  return (
    <article className="py-6">
      <p className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <a className="font-mono text-accent" href={source} target="_blank" rel="noreferrer">
          {item.season} #{item.number} ↗
        </a>
        {/* Panel options are bilingual: `超级对抗赛 University Championship`. */}
        <span>{item.competition.split(" ")[0]}</span>
        <span>{[item.school, item.team].filter(Boolean).join(" ")}</span>
        <time dateTime={item.updatedAt}>{formatDate(item.updatedAt)}</time>
      </p>
      <p className="break-words whitespace-pre-wrap text-ink-2">{item.question}</p>
      <Files files={item.questionFiles} onImage={onImage} />
      {(item.answer || item.answerFiles.length > 0) && (
        <div className="mt-4 border-l-2 border-accent pl-4">
          <p className="break-words whitespace-pre-wrap text-ink">{item.answer}</p>
          <Files files={item.answerFiles} onImage={onImage} />
        </div>
      )}
    </article>
  );
}

function Files({
  files,
  onImage,
}: {
  files: ResourceAttachment[];
  onImage: (image: Image) => void;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      {files.map((file) => (
        <li key={file.url} className="max-w-full">
          {IMAGE.test(new URL(file.url).pathname) ? (
            <button
              type="button"
              className="block cursor-zoom-in"
              onClick={() => onImage({ src: file.url, alt: file.name })}
            >
              <img
                className="h-40 max-w-full rounded border border-line bg-surface object-contain"
                src={file.url}
                alt={file.name}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            </button>
          ) : (
            <a className="break-all text-accent" href={file.url} target="_blank" rel="noreferrer">
              {file.name}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
