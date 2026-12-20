import { Button } from "@herkules/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronLeft, ExternalLink, Link2 } from "lucide-react";
import { useState } from "react";

import type { ResourceAttachment } from "../../../src/library/resources.ts";
import { BookmarkButton } from "../bookmarks/BookmarkButton.tsx";
import { ruleTarget } from "../bookmarks/model.ts";
import { formatDate } from "../lib/format.ts";
import { chinese } from "../lib/title.ts";
import { Lightbox } from "../reader/Lightbox.tsx";
import { rulesRoute } from "../routes.tsx";
import {
  citations,
  gist,
  pairUp,
  threadOf,
  type Rule,
  type RuleBook,
  type Thread,
} from "./model.ts";

const QUESTION = "text-[15px] leading-[1.75] break-words whitespace-pre-line text-ink-2";
const ANSWER =
  "mt-2.5 rounded-md bg-accent-soft px-4 py-3 text-[15px] leading-[1.7] font-medium break-words whitespace-pre-line text-ink";
const IMAGE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

export function RuleDetail({
  rule,
  book,
  source,
}: {
  rule: Rule;
  book: RuleBook;
  source: string | undefined;
}) {
  const { q } = rulesRoute.useRouteContext();
  // File links expire daily, so they come with the answer and not with the season.
  const { data: detail } = useQuery(q.ruleAnswer(rule.season, rule.number));
  const paired = pairUp(rule);
  const thread = threadOf(book, rule);
  const say = (text: string, className: string) =>
    text && (
      <p className={className}>
        {citations(text, rule.number, book.byNumber).map((part, i) =>
          part.cites === undefined ? (
            part.text
          ) : (
            <AnswerLink key={i} rule={book.byNumber.get(part.cites)!} className="underline">
              {part.text}
            </AnswerLink>
          ),
        )}
      </p>
    );

  return (
    <article className="max-w-[860px] px-4 pt-5 pb-16 lg:px-8 lg:pt-7">
      <Link
        to="/rules"
        search={(s) => ({ ...s, season: rule.season })}
        className="mb-3 inline-flex items-center gap-1 text-[13px] lg:hidden"
      >
        <ChevronLeft className="size-3.5" />
        规则答疑
      </Link>
      <header className="mb-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div>
          <h2 className="text-[26px] leading-tight font-semibold">#{rule.number}</h2>
          <p className="mt-1 flex flex-wrap gap-x-3.5 text-[13px] text-muted-foreground">
            <span>{chinese(rule.competition)}</span>
            <span>{chinese(rule.manual)}</span>
            <span>{[rule.school, rule.team].filter(Boolean).join(" ")}</span>
            <time dateTime={rule.updatedAt}>{formatDate(rule.updatedAt)}</time>
          </p>
        </div>
        <div className="flex gap-2">
          <BookmarkButton text {...ruleTarget(rule)} />
          <CopyLink path={`/rules/${rule.season}/${rule.number}`} />
          {source && (
            <Button variant="outline" size="sm" asChild>
              <a href={`${source}?applyId=${rule.id}`} target="_blank" rel="noreferrer">
                <ExternalLink />
                原页
              </a>
            </Button>
          )}
        </div>
      </header>

      {paired ? (
        <>
          {say(paired.question, QUESTION)}
          {say(paired.answer, ANSWER)}
          <ol className="m-0 mt-5 grid list-none gap-6 p-0">
            {paired.pairs.map((pair, i) => (
              <li key={i} className="grid grid-cols-[24px_minmax(0,1fr)]">
                <span className="leading-[26px] text-muted-foreground">{i + 1}</span>
                <div>
                  {say(pair.question, QUESTION)}
                  {say(pair.answer, ANSWER)}
                </div>
              </li>
            ))}
          </ol>
          <Files files={[...(detail?.questionFiles ?? []), ...(detail?.answerFiles ?? [])]} />
        </>
      ) : (
        <>
          {say(rule.question, QUESTION)}
          <Files files={detail?.questionFiles ?? []} />
          {say(rule.answer, ANSWER)}
          <Files files={detail?.answerFiles ?? []} />
        </>
      )}

      {thread && (
        <section className="mt-9">
          <h3 className="mb-2 text-[15px] font-semibold">追问脉络</h3>
          <ul className="m-0 list-none p-0">
            <Branch thread={thread} current={rule.number} />
          </ul>
        </section>
      )}
    </article>
  );
}

function AnswerLink({
  rule,
  ...props
}: {
  rule: Rule;
  className?: string;
  "aria-current"?: "true" | undefined;
  children: React.ReactNode;
}) {
  return (
    <Link
      to="/rules/$season/$number"
      params={{ season: rule.season, number: rule.number }}
      search={(s) => ({ q: s.q, at: s.at })}
      title={rule.answer}
      {...props}
    />
  );
}

function Branch({ thread: { rule, children }, current }: { thread: Thread; current: number }) {
  return (
    <li>
      <AnswerLink
        rule={rule}
        aria-current={rule.number === current ? "true" : undefined}
        className="block rounded-md px-2.5 py-1.5 hover:bg-surface-2 aria-[current=true]:bg-accent-soft"
      >
        <span className="block truncate text-[13px] text-muted-foreground">
          #{rule.number} {gist(rule.question)}
        </span>
        <span className="block truncate text-ink">{rule.answer}</span>
      </AnswerLink>
      {children.length > 0 && (
        <ul className="m-0 ml-3 list-none border-l pl-3">
          {children.map((child) => (
            <Branch key={child.rule.number} thread={child} current={current} />
          ))}
        </ul>
      )}
    </li>
  );
}

function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() =>
        void navigator.clipboard.writeText(location.origin + path).then(() => setCopied(true))
      }
    >
      {copied ? <Check /> : <Link2 />}
      {copied ? "已复制" : "复制链接"}
    </Button>
  );
}

function Files({ files }: { files: readonly ResourceAttachment[] }) {
  const [image, setImage] = useState<ResourceAttachment | null>(null);
  if (files.length === 0) return null;
  return (
    <>
      <ul className="m-0 mt-4 flex list-none flex-wrap items-center gap-3 p-0 text-sm">
        {files.map((file) => (
          <li key={file.url} className="max-w-full">
            {IMAGE.test(new URL(file.url).pathname) ? (
              <button type="button" className="block cursor-zoom-in" onClick={() => setImage(file)}>
                <img
                  className="h-40 max-w-full rounded-md border bg-white object-contain"
                  src={file.url}
                  alt={file.name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              </button>
            ) : (
              <a className="break-all" href={file.url} target="_blank" rel="noreferrer">
                {file.name}
              </a>
            )}
          </li>
        ))}
      </ul>
      <Lightbox src={image?.url ?? null} alt={image?.name ?? ""} onClose={() => setImage(null)} />
    </>
  );
}
