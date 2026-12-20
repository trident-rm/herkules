/** What the top search box understands besides plain words. */
import { FACETS, options, type Article, type Facet, type FacetOption } from "../articles/model.ts";

export const FACET_NAMES: Record<Facet, string> = {
  field: "方向",
  robot: "兵种",
  kind: "类型",
  school: "学校",
  season: "赛季",
};

export interface Term extends FacetOption {
  readonly facet: Facet;
}

export function termsOf(articles: readonly Article[]): Term[] {
  return FACETS.flatMap((facet) =>
    options(articles, {}, facet).map((option) => ({ ...option, facet })),
  );
}

/** `学校:华南` names its facet; anything else searches them all. */
export function parseQuery(text: string): { facet: Facet | null; text: string } {
  const typed = /^\s*(\S+?)\s*[:：]\s*(.*)$/.exec(text);
  const facet = FACETS.find((key) => FACET_NAMES[key] === typed?.[1]) ?? null;
  return { facet, text: (facet ? typed![2]! : text).trim() };
}

const LIMIT = 8;

export function suggest(terms: readonly Term[], query: string): Term[] {
  const { facet, text } = parseQuery(query);
  if (!facet && !text) return [];
  const needle = text.toLowerCase();
  const at = (term: Term) => String(term.value).toLowerCase().indexOf(needle);
  return terms
    .filter((term) => (!facet || term.facet === facet) && at(term) !== -1)
    .sort((a, b) => Number(at(a) > 0) - Number(at(b) > 0) || b.count - a.count)
    .slice(0, LIMIT);
}
