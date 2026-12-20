/**
 * The typed adapter over `hc<AppType>`. It owns the two policies rm-wenku spread
 * across eight screens: the `{ error, error_description }` envelope becomes an
 * `ApiError`, and a 404 becomes `null` on routes where a missing id is data.
 * `fetch` is injectable so the contract test drives the real Hono app.
 */
import type { InferRequestType } from "hono/client";
import { hc } from "hono/client";

import type {
  ArticleAiDTO,
  ArticleDTO,
  EntityDetailDTO,
  ErrorDTO,
  KbBrowseDTO,
  LibraryStatusDTO,
  SearchPageDTO,
  ViewerDTO,
} from "../../../src/api/dto.ts";
import type { AppType } from "../../../src/api/routes.ts"; // type-only: the whole contract
import type { ResourceCatalog, ResourcePage } from "../../../src/library/resources.ts";
import type { RuleAnswer, RuleDetail, RuleOverview } from "../../../src/library/rules.ts";
import type { ArticleIndexEntry } from "../../../src/library/types.ts";
import type {
  Bookmark,
  BookmarkGroup,
  BookmarkState,
  PublicBookmark,
} from "../../../src/bookmarks.ts";
import type { ApiToken } from "../../../src/tokens.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  // Fields are assigned rather than declared as constructor parameters: the
  // package compiles with `erasableSyntaxOnly`, which forbids parameter properties.
  constructor(status: number, code: string, description: string) {
    super(description);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

type Client = ReturnType<typeof hc<AppType>>;
/** Real input types: round 1's `zValidator("query", …)` is what makes `hc` see them (a typo'd key is a compile error). */
export type SearchQuery = InferRequestType<Client["api"]["search"]["$get"]>["query"];
export type KbBrowseQuery = InferRequestType<Client["api"]["kb"]["browse"]["$get"]>["query"];

export interface Profile {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string;
  readonly groups: readonly BookmarkGroup[];
  readonly items: readonly PublicBookmark[];
}

/**
 * One method per route the SPA uses (`/api/kb/entities` has no SPA consumer; `/api/me` is not
 * called — `viewer` answers the same question without a 401).
 */
export interface BbsApi {
  /** Every article, newest first: enough to list, group and filter in the browser. */
  articleIndex(): Promise<ArticleIndexEntry[]>;
  search(query: SearchQuery): Promise<SearchPageDTO>;
  /** `id` is a forum post number or an archive id. */
  article(id: string): Promise<ArticleDTO | null>;
  ai(id: string): Promise<ArticleAiDTO | null>;
  kbBrowse(query: KbBrowseQuery): Promise<KbBrowseDTO>;
  entity(name: string): Promise<EntityDetailDTO | null>;
  status(): Promise<LibraryStatusDTO>;
  resourceCatalog(): Promise<ResourceCatalog>;
  resourcePage(id: string): Promise<ResourcePage | null>;
  ruleOverview(): Promise<RuleOverview>;
  ruleSeason(season: number): Promise<RuleAnswer[]>;
  ruleAnswer(season: number, number: number): Promise<RuleDetail | null>;
  /** `{ viewer: null }` for nobody — never a 401. */
  viewer(): Promise<{ viewer: ViewerDTO | null }>;
  /** The signed-in member's API tokens; 401 for nobody. */
  tokens(): Promise<ApiToken[]>;
  createToken(name: string): Promise<{ token: ApiToken; secret: string }>;
  revokeToken(id: string): Promise<void>;
  /** The signed-in member's bookmarks; 401 for nobody. Every write answers with the new state. */
  bookmarks(): Promise<BookmarkState>;
  /** Puts the item in exactly `groups`; none of them removes it. */
  saveBookmark(item: Omit<Bookmark, "createdAt">): Promise<BookmarkState>;
  createGroup(name: string): Promise<BookmarkState>;
  updateGroup(id: string, change: { name?: string; public?: boolean }): Promise<BookmarkState>;
  deleteGroup(id: string): Promise<BookmarkState>;
  /** A member's public groups. */
  profile(id: string): Promise<Profile | null>;
}

export interface ApiOptions {
  readonly origin: string;
  /** Injectable so the contract test drives the in-process Hono app (`fetchVia(app)`). */
  readonly fetch?: typeof globalThis.fetch;
}

/** The response bodies are trusted as `Wire<T>` (one repo compiles both ends); only the error envelope is parsed. */
async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => null)) as Partial<ErrorDTO> | null;
  throw new ApiError(
    res.status,
    body?.error ?? "http_error",
    body?.error_description ?? `${res.status} ${res.statusText}`,
  );
}

async function ok<T>(res: Response): Promise<T> {
  return res.ok ? ((await res.json()) as T) : fail(res);
}

/** Use for routes whose missing rows are valid results. */
async function okOrNull<T>(res: Response): Promise<T | null> {
  if (res.ok) return (await res.json()) as T;
  return res.status === 404 ? null : fail(res);
}

export function createApi(options: ApiOptions): BbsApi {
  const client = hc<AppType>(options.origin, {
    fetch: options.fetch,
    init: { credentials: "same-origin" }, // the session cookie is what /api/viewer reads
  });
  return {
    articleIndex: async () =>
      (await ok<{ items: ArticleIndexEntry[] }>(await client.api["article-index"].$get())).items,
    search: async (query) => ok<SearchPageDTO>(await client.api.search.$get({ query })),
    article: async (id) =>
      okOrNull<ArticleDTO>(await client.api.articles[":id"].$get({ param: { id } })),
    ai: async (id) =>
      okOrNull<ArticleAiDTO>(await client.api.articles[":id"].ai.$get({ param: { id } })),
    kbBrowse: async (query) => ok<KbBrowseDTO>(await client.api.kb.browse.$get({ query })),
    entity: async (name) =>
      okOrNull<EntityDetailDTO>(await client.api.kb.entities[":name"].$get({ param: { name } })),
    status: async () => ok<LibraryStatusDTO>(await client.api.status.$get()),
    resourceCatalog: async () => ok<ResourceCatalog>(await client.api.resources.$get()),
    resourcePage: async (id) =>
      okOrNull<ResourcePage>(await client.api.resources[":id"].$get({ param: { id } })),
    ruleOverview: async () => ok<RuleOverview>(await client.api.rules.$get()),
    ruleSeason: async (season) =>
      ok<RuleAnswer[]>(
        await client.api.rules[":season"].$get({ param: { season: String(season) } }),
      ),
    ruleAnswer: async (season, number) =>
      okOrNull<RuleDetail>(
        await client.api.rules[":season"][":number"].$get({
          param: { season: String(season), number: String(number) },
        }),
      ),
    viewer: async () => ok<{ viewer: ViewerDTO | null }>(await client.api.viewer.$get()),
    tokens: async () => (await ok<{ items: ApiToken[] }>(await client.api.tokens.$get())).items,
    createToken: async (name) =>
      ok<{ token: ApiToken; secret: string }>(await client.api.tokens.$post({ json: { name } })),
    revokeToken: async (id) => {
      const res = await client.api.tokens[":id"].$delete({ param: { id } });
      // A 404 means it is already revoked.
      if (!res.ok && res.status !== 404) await fail(res);
    },
    bookmarks: async () => ok<BookmarkState>(await client.api.bookmarks.$get()),
    saveBookmark: async (item) =>
      ok<BookmarkState>(await client.api.bookmarks.$put({ json: item })),
    createGroup: async (name) =>
      ok<BookmarkState>(await client.api.bookmarks.groups.$post({ json: { name } })),
    updateGroup: async (id, change) =>
      ok<BookmarkState>(
        await client.api.bookmarks.groups[":id"].$patch({ param: { id }, json: change }),
      ),
    deleteGroup: async (id) =>
      ok<BookmarkState>(await client.api.bookmarks.groups[":id"].$delete({ param: { id } })),
    profile: async (id) =>
      okOrNull<Profile>(await client.api.profiles[":id"].$get({ param: { id } })),
  };
}
export type { ErrorDTO };
