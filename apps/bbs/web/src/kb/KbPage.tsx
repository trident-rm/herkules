/**
 * `/kb` — the knowledge-base browse screen: facets, the card grid, and a summary
 * column (pitfall teaser + entity tallies) derived from the SAME cards the grid
 * shows, so the tallies always agree with the current filter (`kb/model.ts`).
 */
import { Badge } from "@herkules/ui/components/badge";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bot, Compass, FileText } from "lucide-react";

import type { KbBrowseDTO } from "../../../src/api/dto.ts";
import { Disclosure } from "../shell/Disclosure.tsx";
import { kbRoute } from "../routes.tsx";
import { FacetBar } from "../shell/facets.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { KbCardBody } from "./KbCard.tsx";
import type { KbCardDTO } from "./KbCard.tsx";
import { LIST } from "../articles/ArticleRow.tsx";
import { PITFALL_LIMIT, countEntities, roundRobin, splitEntities } from "./model.ts";

type FacetCount = KbBrowseDTO["genres"][number];

const CHIP = "font-normal [&_small]:ml-[5px] [&_small]:text-[11px] [&_small]:opacity-70";

export function KbPage() {
  usePageTitle("知识库");
  const search = kbRoute.useSearch();
  const { q } = kbRoute.useRouteContext();
  const { data } = useSuspenseQuery(q.kbBrowse(search));
  const navigate = useNavigate();

  const cards = data.cards;
  // `roundRobin` is generic over lists, so the card each pitfall came from is
  // paired in before the interleave — the feed needs both to link back.
  const pitfalls = roundRobin(
    cards.map((card) => card.pitfalls.map((text) => ({ card, text }))),
    PITFALL_LIMIT,
  );
  const tallies = countEntities(cards);
  const { common, rest } = splitEntities(tallies);

  return (
    <div className="screen">
      <div className="mb-3 flex items-baseline gap-3">
        <h1 className="screen-title">知识库</h1>
        <span className="text-muted-foreground">{data.total}</span>
      </div>
      <FacetBar
        groups={[
          {
            key: "genre",
            label: "体裁",
            icon: FileText,
            value: search.genre,
            options: named(data.genres),
          },
          {
            key: "domain",
            label: "领域",
            icon: Compass,
            value: search.domain,
            options: named(data.domains),
          },
          {
            key: "robot",
            label: "兵种",
            icon: Bot,
            value: search.robot,
            options: named(data.robotTypes),
          },
        ]}
        onChange={(key, value) => void navigate({ to: "/kb", search: { ...search, [key]: value } })}
      />
      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        <aside
          className="flex flex-col gap-6 max-lg:order-last lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:[scrollbar-width:thin]"
          aria-label="汇总"
        >
          {pitfalls.length > 0 && (
            <section>
              <h2 className="mb-2.5 text-[13px] font-semibold">踩坑速览</h2>
              <ul className="flex flex-col gap-3 text-[13.5px] leading-relaxed text-ink-2">
                {pitfalls.map(({ card, text }, i) => (
                  <li className="border-l-2 border-warn pl-3" key={`${card.articleId}-${i}`}>
                    {text}
                    <Link
                      className="mt-0.5 block text-xs text-muted-foreground hover:text-accent"
                      to="/articles/$id"
                      params={{ id: card.articleId }}
                    >
                      {card.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {common.length > 0 && (
            <section>
              <h2 className="mb-2.5 text-[13px] font-semibold">常见条目</h2>
              <div className="flex flex-wrap gap-1.5">
                {common.map((e) => (
                  <Badge variant="outline" className={CHIP} key={e.name} asChild>
                    <Link to="/kb/$name" params={{ name: e.name }}>
                      {e.name}
                      <small>{e.count}</small>
                    </Link>
                  </Badge>
                ))}
              </div>
            </section>
          )}
          {rest.length > 0 && (
            <Disclosure
              title={
                <>
                  全部条目<small className="ml-[5px] text-[11px]">{tallies.length}</small>
                </>
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {rest.map((e) => (
                  <Badge variant="outline" className={CHIP} key={e.name} asChild>
                    <Link to="/kb/$name" params={{ name: e.name }}>
                      {e.name}
                    </Link>
                  </Badge>
                ))}
              </div>
            </Disclosure>
          )}
        </aside>

        <ol className={`${LIST} m-0 flex list-none flex-col p-0 lg:col-start-1 lg:row-start-1`}>
          {cards.length === 0 && <li className="p-4 text-muted-foreground">没有匹配的条目</li>}
          {cards.map((card) => (
            <Card key={card.articleId} card={card} />
          ))}
        </ol>
      </div>
    </div>
  );
}

const named = (items: readonly FacetCount[]) =>
  items.map(({ name, count }) => ({ value: name, count }));

function Card({ card }: { card: KbCardDTO }) {
  // Cards carry the raw forum title (no `titleParts` on the KB wire), so it is shown as-is.
  const entities = card.entities.slice(0, 6);
  return (
    <li className="grid gap-1.5 border-t border-line-2 px-4 py-3.5 first:border-t-0">
      <h2 className="m-0 font-body text-base leading-[1.4] font-semibold [&_a]:text-ink [&_a:hover]:text-accent">
        <Link to="/articles/$id" params={{ id: card.articleId }}>
          {card.title}
        </Link>
      </h2>
      <KbCardBody card={card} />
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {card.genre && (
          <Badge variant="outline" className={CHIP} asChild>
            <Link to="/kb" search={(s) => ({ ...s, genre: card.genre })}>
              {card.genre}
            </Link>
          </Badge>
        )}
        {card.domain.map((d) => (
          <Badge variant="outline" className={CHIP} key={`d-${d}`} asChild>
            <Link to="/kb" search={(s) => ({ ...s, domain: d })}>
              {d}
            </Link>
          </Badge>
        ))}
        {card.robotTypes.map((r) => (
          <Badge variant="outline" className={CHIP} key={`r-${r}`} asChild>
            <Link to="/kb" search={(s) => ({ ...s, robot: r })}>
              {r}
            </Link>
          </Badge>
        ))}
        {entities.length > 0 && <span className="h-3.5 w-px bg-line" aria-hidden="true" />}
        {entities.map((e) => (
          <Badge variant="outline" className={CHIP} key={`e-${e}`} asChild>
            <Link to="/kb/$name" params={{ name: e }}>
              {e}
            </Link>
          </Badge>
        ))}
      </div>
    </li>
  );
}
