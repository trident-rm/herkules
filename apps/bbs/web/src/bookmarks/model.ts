/** Bookmarks store only what they point to. The browser already holds the titles, so it joins them here. */
import type { Bookmark, BookmarkKind, BookmarkState } from "../../../src/bookmarks.ts";
import type { ResourceCatalog, ResourceNode } from "../../../src/library/resources.ts";
import type { RuleAnswer } from "../../../src/library/rules.ts";
import type { ArticleIndexEntry } from "../../../src/library/types.ts";
import { articlesOf, type Article } from "../articles/model.ts";
import { gist, ruleBook, type Rule } from "../rules/model.ts";

export interface Target {
  readonly kind: BookmarkKind;
  readonly target: string;
}

export const same = (a: Target) => (b: Target) => a.kind === b.kind && a.target === b.target;

export const ruleTarget = (rule: { season: number; number: number }): Target => ({
  kind: "rule",
  target: `${rule.season}/${rule.number}`,
});

/** The state a save will lead to, shown before the server answers. */
export function withBookmark(
  state: BookmarkState,
  item: Target & { note: string; groups: string[] },
): BookmarkState {
  const held = state.items.find(same(item));
  const others = state.items.filter((other) => other !== held);
  if (item.groups.length === 0) return { ...state, items: others };
  if (!held) {
    return { ...state, items: [{ ...item, createdAt: new Date().toISOString() }, ...others] };
  }
  const items = state.items.map((other): Bookmark =>
    other === held ? { ...held, ...item } : other,
  );
  return { ...state, items };
}

/** Shared by the route loader and the screen, including after edits. */
export function titleSources(items: readonly Target[]) {
  const rules = items.filter((item) => item.kind === "rule");
  return {
    articles: items.some((item) => item.kind === "article"),
    documents: items.some((item) => item.kind === "document"),
    seasons: [...new Set(rules.map((item) => Number(item.target.split("/")[0])))],
  };
}

export interface Sources {
  readonly index: readonly ArticleIndexEntry[];
  readonly catalog: ResourceCatalog | undefined;
  readonly rules: ReadonlyMap<number, readonly RuleAnswer[]>;
}

/** What a bookmark points to; `gone` when this site no longer has it. */
export type Resolved =
  | { readonly kind: "article"; readonly title: string; readonly at: string; article: Article }
  | { readonly kind: "document"; readonly title: string; readonly at: string | undefined }
  | { readonly kind: "rule"; readonly title: string; readonly at: string; readonly rule: Rule }
  | { readonly kind: "gone" };

function findNode(nodes: readonly ResourceNode[], id: string): ResourceNode | undefined {
  for (const node of nodes) {
    const found = node.id === id ? node : findNode(node.children, id);
    if (found) return found;
  }
  return undefined;
}

export function resolve({ kind, target }: Target, { index, catalog, rules }: Sources): Resolved {
  switch (kind) {
    case "article": {
      const article = articlesOf(index).find((entry) => entry.id === target);
      return article ? { kind, title: article.title, at: article.at, article } : { kind: "gone" };
    }
    case "document": {
      if (!catalog) return { kind: "gone" };
      const node = findNode(catalog.tree, target);
      return node ? { kind, title: node.title, at: catalog.updatedAt[target] } : { kind: "gone" };
    }
    case "rule": {
      const [season, number] = target.split("/").map(Number);
      const rule = ruleBook(rules.get(season!) ?? []).byNumber.get(number!);
      return rule
        ? { kind, title: gist(rule.question), at: rule.updatedAt, rule }
        : { kind: "gone" };
    }
  }
}
