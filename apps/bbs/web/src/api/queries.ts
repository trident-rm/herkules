/**
 * THE query-key factory. Keys are `["bbs", kind, ...args]`; nobody else writes a
 * queryKey. Cache policy lives with the key, and `q` travels in the router
 * context (no module singleton) so loaders, screens and the contract test all
 * go through one instance built from one `BbsApi`.
 */
import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";

import type { KbSearch, RankedSearch } from "../url.ts";
import type { BbsApi } from "./client.ts";

const MIN = 60_000;

export function createQueries(api: BbsApi) {
  return {
    resourceCatalog: () =>
      queryOptions({
        queryKey: ["bbs", "resource-catalog"] as const,
        queryFn: () => api.resourceCatalog(),
        staleTime: 10 * MIN,
      }),
    resourcePage: (id: string) =>
      queryOptions({
        queryKey: ["bbs", "resource-page", id] as const,
        queryFn: () => api.resourcePage(id),
        staleTime: 10 * MIN,
      }),
    ruleOverview: () =>
      queryOptions({
        queryKey: ["bbs", "rule-overview"] as const,
        queryFn: () => api.ruleOverview(),
        staleTime: 10 * MIN,
      }),
    ruleSeason: (season: number) =>
      queryOptions({
        queryKey: ["bbs", "rule-season", season] as const,
        queryFn: () => api.ruleSeason(season),
        staleTime: 10 * MIN,
      }),
    ruleAnswer: (season: number, number: number) =>
      queryOptions({
        queryKey: ["bbs", "rule-answer", season, number] as const,
        queryFn: () => api.ruleAnswer(season, number),
        staleTime: 10 * MIN,
      }),
    articleIndex: () =>
      queryOptions({
        queryKey: ["bbs", "article-index"] as const,
        queryFn: () => api.articleIndex(),
        staleTime: 10 * MIN,
      }),
    search: (s: RankedSearch & { q: string }) =>
      infiniteQueryOptions({
        queryKey: ["bbs", "search", s] as const,
        queryFn: ({ pageParam }) => api.search({ ...s, cursor: pageParam }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextCursor ?? undefined,
        placeholderData: keepPreviousData,
        staleTime: 10 * MIN,
      }),
    article: (id: string) =>
      queryOptions({
        queryKey: ["bbs", "article", id] as const,
        queryFn: () => api.article(id),
        staleTime: 30 * MIN,
      }),
    ai: (id: string) =>
      queryOptions({
        queryKey: ["bbs", "ai", id] as const,
        queryFn: () => api.ai(id),
        staleTime: 30 * MIN,
      }),
    kbBrowse: (s: KbSearch) =>
      queryOptions({
        queryKey: ["bbs", "kb", s] as const,
        queryFn: () => api.kbBrowse({ ...s, limit: "300" }),
        placeholderData: keepPreviousData, // 300 cards per facet click; never flash empty
        staleTime: 5 * MIN,
      }),
    entity: (name: string) =>
      queryOptions({
        queryKey: ["bbs", "entity", name] as const,
        queryFn: () => api.entity(name),
        staleTime: 5 * MIN,
      }),
    status: () =>
      queryOptions({
        queryKey: ["bbs", "status"] as const,
        queryFn: () => api.status(),
        staleTime: Infinity,
      }),
    viewer: () =>
      queryOptions({
        queryKey: ["bbs", "viewer"] as const,
        queryFn: () => api.viewer(),
        staleTime: 30_000,
        refetchOnWindowFocus: true, // a sign-in in another tab shows up
      }),
    tokens: () =>
      queryOptions({
        queryKey: ["bbs", "tokens"] as const,
        queryFn: () => api.tokens(),
        staleTime: 30_000,
      }),
    bookmarks: () =>
      queryOptions({
        queryKey: ["bbs", "bookmarks"] as const,
        queryFn: () => api.bookmarks(),
        staleTime: 30_000,
      }),
    profile: (id: string) =>
      queryOptions({
        queryKey: ["bbs", "profile", id] as const,
        queryFn: () => api.profile(id),
        staleTime: 0, // its owner may have just changed it
      }),
  };
}
export type Queries = ReturnType<typeof createQueries>;
