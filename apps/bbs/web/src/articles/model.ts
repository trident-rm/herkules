/**
 * The article index as typed facets. The server sends every article once; the
 * browser lists, counts and filters them here. Tags have the shape `方向/X`,
 * where X is a robot (兵种) or a kind of post (类型).
 */
import type { ArticleIndexEntry } from "../../../src/library/types.ts";
import type { TreeNode } from "../shell/Tree.tsx";

export const FACETS = ["field", "robot", "kind", "school", "season"] as const;
export type Facet = (typeof FACETS)[number];

export interface ArticleFilter {
  field?: string | undefined;
  robot?: string | undefined;
  kind?: string | undefined;
  school?: string | undefined;
  season?: number | undefined;
}

export interface Article extends ArticleIndexEntry {
  readonly school: string | null;
  /** The team's own name, without its school. */
  readonly squad: string | null;
  readonly year: number | null;
  readonly official: boolean;
  readonly topics: readonly Topic[];
}

interface Topic {
  readonly field: string;
  readonly robot?: string;
  readonly kind?: string;
}

const ROBOTS = ["步兵", "英雄", "工程", "哨兵", "空中机器人", "飞镖系统", "雷达", "场地道具"];
const SCHOOL = /^\s*([^\s\-—_·|]*?(?:大学|学院|联队)(?:（[^）]*）|\([^)]*\))?)/;

function topicOf(tag: string): Topic {
  const slash = tag.indexOf("/");
  if (slash === -1) return { field: tag };
  const [field, leaf] = [tag.slice(0, slash), tag.slice(slash + 1)];
  if (leaf === field) return { field };
  return ROBOTS.includes(leaf) ? { field, robot: leaf } : { field, kind: leaf };
}

export function toArticle(entry: ArticleIndexEntry): Article {
  const school = SCHOOL.exec(entry.team ?? "")?.[1] ?? null;
  const squad = entry.team
    ?.trim()
    .slice(school?.length ?? 0)
    .replace(/^[\s\-—_·|]+/, "");
  const topics = entry.tags.map(topicOf);
  const year = /20\d\d/.exec(entry.season ?? "")?.[0];
  return {
    ...entry,
    // `【RM2027 赛季 …通知】` parses as season `RM2027` and a topic that starts mid-phrase.
    title:
      entry.season && entry.title.startsWith("赛季")
        ? `${entry.season} ${entry.title}`
        : entry.title,
    school,
    squad: squad || null,
    year: year ? Number(year) : null,
    official: topics.some((topic) => topic.field === "官方信息"),
    topics,
  };
}

const derived = new WeakMap<readonly ArticleIndexEntry[], Article[]>();
/** Derived once per response, however many components ask. */
export function articlesOf(entries: readonly ArticleIndexEntry[]): Article[] {
  let articles = derived.get(entries);
  if (!articles) derived.set(entries, (articles = entries.map(toArticle)));
  return articles;
}

/** 方向 qualifies 兵种 and 类型: 机械 + 步兵 means the tag 机械/步兵, not one of each. */
export function matches(article: Article, filter: ArticleFilter): boolean {
  const { field, robot, kind, school, season } = filter;
  const has = (key: "robot" | "kind", value: string | undefined) =>
    value === undefined ||
    article.topics.some((t) => t[key] === value && (field === undefined || t.field === field));
  return (
    (school === undefined || article.school === school) &&
    (season === undefined || article.year === season) &&
    (field === undefined || article.topics.some((t) => t.field === field)) &&
    has("robot", robot) &&
    has("kind", kind)
  );
}

function values(article: Article, facet: Facet): (string | number)[] {
  if (facet === "school") return article.school ? [article.school] : [];
  if (facet === "season") return article.year ? [article.year] : [];
  return [...new Set(article.topics.flatMap((topic) => topic[facet] ?? []))];
}

export interface FacetOption {
  readonly value: string | number;
  readonly count: number;
}

/** What choosing each value of `facet` would leave, under the other filters. */
export function options(
  articles: readonly Article[],
  filter: ArticleFilter,
  facet: Facet,
): FacetOption[] {
  const counts = new Map<string | number, number>();
  for (const article of articles) {
    for (const value of values(article, facet)) {
      if (matches(article, { ...filter, [facet]: value })) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (facet === "season" ? Number(b.value) - Number(a.value) : b.count - a.count));
}

export const LENSES = ["方向", "兵种", "学校"] as const;
export type Lens = (typeof LENSES)[number];
type Node = TreeNode<ArticleFilter>;

const AXES: Record<Lens, readonly [Facet, ...Facet[]]> = {
  方向: ["field", "robot", "kind"],
  兵种: ["robot", "field"],
  学校: ["school", "season"],
};

export function articleTree(articles: readonly Article[], lens: Lens): Node[] {
  const [top, ...rest] = AXES[lens];
  const nodes = (filter: ArticleFilter, facet: Facet, children: (f: ArticleFilter) => Node[]) =>
    options(articles, filter, facet).map(({ value, count }): Node => {
      const next = { ...filter, [facet]: value };
      return {
        key: filterKey(next),
        label: String(value),
        count,
        value: next,
        children: children(next),
      };
    });
  return nodes({}, top, (filter) => rest.flatMap((facet) => nodes(filter, facet, () => [])));
}

export function filterKey(filter: ArticleFilter): string {
  return FACETS.map((key) => filter[key] ?? "").join("/");
}
