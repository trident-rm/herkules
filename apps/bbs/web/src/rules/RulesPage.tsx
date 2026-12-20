/**
 * `/rules` and `/rules/{season}/{number}`: the season's answers beside the open
 * one. Both URLs render this component, so choosing an answer keeps the list's
 * filter and scroll position. Phones show the list or the answer, not both.
 */
import { Input } from "@herkules/ui/components/input";
import { cn } from "@herkules/ui/lib/utils";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { rulesRoute } from "../routes.tsx";
import { LoadMore } from "../shell/LoadMore.tsx";
import { NotFound } from "../shell/NotFound.tsx";
import { Segmented, SEGMENT } from "../shell/Segmented.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { gist, nodeAt, ruleBook, words, type Rule } from "./model.ts";
import { RuleDetail } from "./RuleDetail.tsx";

const PAGE = 60;
/** Characters of context kept before a match that a two-line preview would cut off. */
const LEAD = 24;

export function RulesPage() {
  const { q } = rulesRoute.useRouteContext();
  const { data: overview } = useSuspenseQuery(q.ruleOverview());
  const search = rulesRoute.useSearch();
  const opened = useParams({ from: "/rules/$season/$number", shouldThrow: false });
  const season = opened?.season ?? search.season ?? overview.seasons[0]?.season;
  if (season === undefined) return <NotFound title="规则答疑等待首次同步" />;
  return <SeasonAnswers key={season} season={season} opened={opened?.number} />;
}

function SeasonAnswers({ season, opened }: { season: number; opened: number | undefined }) {
  const { q } = rulesRoute.useRouteContext();
  const { data: overview } = useSuspenseQuery(q.ruleOverview());
  const { data: rows } = useSuspenseQuery(q.ruleSeason(season));
  const search = rulesRoute.useSearch();
  const navigate = useNavigate();
  const book = ruleBook(rows);

  // The URL follows the box, not the other way round, so typing pinyin is never interrupted.
  const [text, setText] = useState(search.q ?? "");
  const sent = useRef(search.q ?? "");
  useEffect(() => {
    if ((search.q ?? "") === sent.current) return;
    sent.current = search.q ?? "";
    setText(sent.current);
  }, [search.q]);

  const needle = useDeferredValue(text);
  const node = useMemo(() => nodeAt(book, search.at), [book, search.at]);
  const found = useMemo(() => {
    const terms = words(needle);
    return book.rules.filter(
      (rule) => (!node || node.value(rule)) && terms.every((term) => rule.haystack.includes(term)),
    );
  }, [book, node, needle]);

  const rule = opened === undefined ? found[0] : book.byNumber.get(opened);
  usePageTitle(opened === undefined || !rule ? "规则答疑" : `规则答疑 ${season} #${opened}`);

  function onText(value: string) {
    setText(value);
    sent.current = value.trim();
    void navigate({
      to: ".",
      search: (s) => ({ ...s, q: value.trim() || undefined }),
      replace: true,
      resetScroll: false,
    });
  }

  return (
    <div className="lg:grid lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
      <section
        className={cn(
          "bg-surface lg:sticky lg:top-14 lg:flex lg:h-[calc(100dvh-3.5rem)] lg:flex-col lg:border-r",
          opened !== undefined && "max-lg:hidden",
        )}
      >
        <div className="grid gap-2.5 border-b p-4">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-lg font-semibold">规则答疑</h1>
            <Segmented label="赛季">
              {overview.seasons.map((item, index) => (
                <Link
                  key={item.season}
                  to="/rules"
                  search={{ season: index === 0 ? undefined : item.season }}
                  className={SEGMENT}
                  activeOptions={{ exact: true }}
                  aria-current={item.season === season ? "true" : undefined}
                  data-on={item.season === season || undefined}
                >
                  {item.season}
                </Link>
              ))}
            </Segmented>
          </div>
          <Input
            type="search"
            aria-label="筛选规则答疑"
            placeholder="筛选：伸展尺寸 机械臂"
            className="bg-paper"
            maxLength={200}
            autoComplete="off"
            value={text}
            onChange={(event) => onText(event.target.value)}
          />
          <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
            {node ? (
              <Link
                to="."
                search={(s) => ({ ...s, at: undefined })}
                className="inline-flex min-w-0 items-center gap-1 text-accent"
                aria-label={`清除分类 ${node.key}`}
              >
                <span className="truncate">{node.key.split("/").slice(1).join(" › ")}</span>
                <X className="size-3.5 flex-none" />
              </Link>
            ) : (
              <span />
            )}
            <span>{found.length} 条</span>
          </div>
        </div>
        <RuleList
          key={`${search.at}|${needle}`}
          rules={found}
          terms={words(needle)}
          current={rule?.number}
        />
      </section>
      <div className={cn("min-w-0", opened === undefined && "max-lg:hidden")}>
        {rule ? (
          <RuleDetail
            key={rule.id}
            rule={rule}
            book={book}
            source={overview.seasons.find((item) => item.season === season)?.url}
          />
        ) : (
          opened !== undefined && <NotFound title={`${season} 赛季没有 #${opened}`} />
        )}
      </div>
    </div>
  );
}

function RuleList({
  rules,
  terms,
  current,
}: {
  rules: readonly Rule[];
  terms: readonly string[];
  current: number | undefined;
}) {
  const [shown, setShown] = useState(PAGE);
  const onMore = useCallback(() => setShown((n) => n + PAGE), []);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A deep link's answer may be rows below the fold of the list.
    list.current?.querySelector("[data-open]")?.scrollIntoView({ block: "nearest" });
  }, [current]);

  if (rules.length === 0) return <p className="p-4 text-muted-foreground">没有匹配的答疑</p>;
  return (
    <div ref={list} className="min-h-0 flex-1 lg:overflow-y-auto lg:[scrollbar-width:thin]">
      {rules.slice(0, shown).map((rule) => (
        <Link
          key={rule.id}
          to="/rules/$season/$number"
          params={{ season: rule.season, number: rule.number }}
          search={(s) => ({ q: s.q, at: s.at })}
          data-open={rule.number === current || undefined}
          className="grid grid-cols-[34px_minmax(0,1fr)] gap-x-2 border-b border-line-2 px-4 py-2.5 hover:bg-surface-2/60 data-open:bg-accent-soft max-lg:data-open:bg-transparent"
        >
          <span className="text-[13px] leading-[21px] text-muted-foreground">{rule.number}</span>
          <span className="min-w-0">
            <span className="line-clamp-2 text-[13px] leading-[21px] text-muted-foreground">
              <Marked text={preview(gist(rule.question), terms)} terms={terms} />
            </span>
            <span className="line-clamp-2 leading-[21px] font-medium text-ink">
              <Marked text={rule.answer || "见附件"} terms={terms} />
            </span>
          </span>
        </Link>
      ))}
      {shown < rules.length && <LoadMore onMore={onMore} />}
    </div>
  );
}

/** Starts the preview near the first match when that match would be out of sight. */
function preview(question: string, terms: readonly string[]): string {
  const at = terms[0] ? question.toLowerCase().indexOf(terms[0]) : -1;
  return at > LEAD * 2 ? `…${question.slice(at - LEAD)}` : question;
}

function Marked({ text, terms }: { text: string; terms: readonly string[] }) {
  if (terms.length === 0) return text;
  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  // `split` with a capture group puts every match at an odd index.
  return text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
