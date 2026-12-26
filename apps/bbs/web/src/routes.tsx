/**
 * The URL contract and the data dependency of every screen, in one file — the
 * browser-side `app.ts`. Read this to answer "what does URL X load".
 */
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
  redirect,
  stripSearchParams,
} from "@tanstack/react-router";

import { AboutPage } from "./about/AboutPage.tsx";
import type { BbsApi } from "./api/client.ts";
import type { Queries } from "./api/queries.ts";
import { titleSources, type Target } from "./bookmarks/model.ts";
import { ArticlesPage } from "./articles/ArticlesPage.tsx";
import { HomePage } from "./home/HomePage.tsx";
import { ArticlePage } from "./reader/ArticlePage.tsx";
import { ResourceDirectory, ResourceReader } from "./resources/ResourcePages.tsx";
import { RulesPage } from "./rules/RulesPage.tsx";
import { SearchPage } from "./search/SearchPage.tsx";
import { App } from "./shell/App.tsx";
import { NotFound } from "./shell/NotFound.tsx";
import { RouteError } from "./shell/RouteError.tsx";
import { FeedSkeleton, ReaderSkeleton } from "./shell/Skeletons.tsx";
import {
  accountSearch,
  articleFilter,
  articleTab,
  groupSearch,
  kbSearch,
  rankedSearch,
  rulesSearch,
  SCOPE,
} from "./url.ts";

/** What every loader and screen can reach without importing a singleton. */
export interface RouterContext {
  readonly queryClient: QueryClient;
  readonly q: Queries;
  /** For the writes; every read goes through `q`. */
  readonly api: BbsApi;
}

/** The shell. `errorComponent` is deliberately NOT here: a screen's failure must not replace the header. */
export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: App,
  // Wrapped: `NotFound`'s props are all optional, and TypeScript's weak-type check
  // rejects such a component where the router passes `NotFoundRouteProps`.
  notFoundComponent: () => <NotFound />,
});

const parent = () => rootRoute;
/** Every child route carries the same per-route error boundary; `screen()` as a generic helper erased the path types. */
const errorComponent = RouteError;

export const homeRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/",
  loader: ({ context: { queryClient, q } }) =>
    Promise.all([
      queryClient.ensureQueryData(q.articleIndex()),
      queryClient.ensureQueryData(q.resourceCatalog()),
      queryClient.ensureQueryData(q.ruleOverview()),
    ]),
  pendingComponent: FeedSkeleton,
  component: HomePage,
});

export const articlesRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/article",
  validateSearch: articleFilter,
  loader: ({ context: { queryClient, q } }) => queryClient.ensureQueryData(q.articleIndex()),
  pendingComponent: FeedSkeleton,
  component: ArticlesPage,
});

export const articleRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/article/$id",
  validateSearch: articleTab,
  loader: ({ context: { queryClient, q }, params, cause }) => {
    if (!/^[1-9]\d{0,18}$/.test(params.id)) throw notFound();
    if (cause !== "preload") void queryClient.prefetchQuery(q.ai(params.id)); // hover must not fan out AI reads
    return queryClient.ensureQueryData(q.article(params.id));
  },
  pendingComponent: ReaderSkeleton,
  component: ArticlePage,
});

/** Knowledge-base records know articles by archive id only; the server does the same for typed URLs. */
export const archiveIdRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/articles/$id",
  loader: async ({ context: { queryClient, q }, params }) => {
    const article = await queryClient.ensureQueryData(q.article(params.id));
    if (!article) throw notFound();
    const id = article.sourceArticleId;
    queryClient.setQueryData(q.article(id).queryKey, article);
    throw redirect({ to: "/article/$id", params: { id }, replace: true });
  },
});

export const searchRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/search",
  validateSearch: rankedSearch,
  search: { middlewares: [stripSearchParams({ scope: SCOPE })] },
  beforeLoad: ({ search }) => {
    if (!search.q) throw redirect({ to: "/article" });
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context: { queryClient, q }, deps }) =>
    queryClient.ensureInfiniteQueryData(q.search({ ...deps, q: deps.q ?? "" })), // q is non-blank past beforeLoad
  pendingComponent: FeedSkeleton,
  component: SearchPage,
});

export const kbRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/kb",
  validateSearch: kbSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context: { queryClient, q }, deps }) => queryClient.ensureQueryData(q.kbBrowse(deps)),
  component: lazyRouteComponent(() => import("./kb/KbPage.tsx"), "KbPage"),
});

export const entityRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/kb/$name",
  loader: ({ context: { queryClient, q }, params }) =>
    queryClient.ensureQueryData(q.entity(params.name)),
  component: lazyRouteComponent(() => import("./kb/EntityPage.tsx"), "EntityPage"),
});

export const documentsRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/wiki/20204847",
  loader: ({ context: { queryClient, q } }) => queryClient.ensureQueryData(q.resourceCatalog()),
  component: ResourceDirectory,
});

export const documentRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/wiki/20204847/$id",
  loader: ({ context: { queryClient, q }, params }) =>
    Promise.all([
      queryClient.ensureQueryData(q.resourceCatalog()),
      queryClient.ensureQueryData(q.resourcePage(params.id)),
    ]),
  pendingComponent: ReaderSkeleton,
  component: ResourceReader,
});

/** Renders both the list and the open answer; its children only name the URL. */
export const rulesRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/rules",
  validateSearch: rulesSearch,
  loader: ({ context: { queryClient, q } }) => queryClient.ensureQueryData(q.ruleOverview()),
  pendingComponent: FeedSkeleton,
  component: RulesPage,
});

export const rulesIndexRoute = createRoute({
  getParentRoute: () => rulesRoute,
  path: "/",
  loaderDeps: ({ search }) => ({ season: search.season }),
  loader: async ({ context: { queryClient, q }, deps }) => {
    const { seasons } = await queryClient.ensureQueryData(q.ruleOverview());
    const season = deps.season ?? seasons[0]?.season;
    if (season !== undefined) await queryClient.ensureQueryData(q.ruleSeason(season));
  },
});

const NUMERIC = /^[1-9]\d{0,8}$/;
export const ruleRoute = createRoute({
  getParentRoute: () => rulesRoute,
  path: "$season/$number",
  params: {
    parse: ({ season, number }) => {
      if (!NUMERIC.test(season) || !NUMERIC.test(number)) throw notFound();
      return { season: Number(season), number: Number(number) };
    },
    stringify: ({ season, number }) => ({ season: String(season), number: String(number) }),
  },
  loader: ({ context: { queryClient, q }, params: { season, number } }) => {
    void queryClient.prefetchQuery(q.ruleAnswer(season, number));
    return queryClient.ensureQueryData(q.ruleSeason(season));
  },
});

export const statusRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/status",
  loader: ({ context: { queryClient, q } }) => queryClient.ensureQueryData(q.status()),
  component: lazyRouteComponent(() => import("./status/StatusPage.tsx"), "StatusPage"),
});

export const aboutRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/about",
  component: AboutPage,
});

export const accountRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/account",
  validateSearch: accountSearch,
  loader: async ({ context: { queryClient, q } }) => {
    const { viewer } = await queryClient.ensureQueryData(q.viewer());
    if (viewer) await queryClient.ensureQueryData(q.tokens());
  },
  component: lazyRouteComponent(() => import("./account/AccountPage.tsx"), "AccountPage"),
});

/** Titles come from the same lists the other pages use. */
const loadTitles = ({ queryClient, q }: RouterContext, items: readonly Target[]) => {
  const { articles, documents, seasons } = titleSources(items);
  return Promise.all([
    articles && queryClient.ensureQueryData(q.articleIndex()),
    documents && queryClient.ensureQueryData(q.resourceCatalog()),
    ...seasons.map((season) => queryClient.ensureQueryData(q.ruleSeason(season))),
  ]);
};

export const bookmarksRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/bookmarks",
  validateSearch: groupSearch,
  loader: async ({ context }) => {
    const { queryClient, q } = context;
    const { viewer } = await queryClient.ensureQueryData(q.viewer());
    if (viewer) await loadTitles(context, (await queryClient.ensureQueryData(q.bookmarks())).items);
  },
  pendingComponent: FeedSkeleton,
  component: lazyRouteComponent(() => import("./bookmarks/BookmarksPage.tsx"), "BookmarksPage"),
});

export const profileRoute = createRoute({
  getParentRoute: parent,
  errorComponent,
  path: "/u/$id",
  validateSearch: groupSearch,
  loader: async ({ context, params }) => {
    const { queryClient, q } = context;
    const { viewer } = await queryClient.ensureQueryData(q.viewer());
    const profile = viewer && (await queryClient.ensureQueryData(q.profile(params.id)));
    if (profile) await loadTitles(context, profile.items);
  },
  pendingComponent: FeedSkeleton,
  component: lazyRouteComponent(() => import("./bookmarks/ProfilePage.tsx"), "ProfilePage"),
});

export const routeTree = rootRoute.addChildren([
  homeRoute,
  articlesRoute,
  articleRoute,
  archiveIdRoute,
  searchRoute,
  kbRoute,
  entityRoute,
  documentsRoute,
  documentRoute,
  rulesRoute.addChildren([rulesIndexRoute, ruleRoute]),
  statusRoute,
  aboutRoute,
  accountRoute,
  bookmarksRoute,
  profileRoute,
]);

export function createAppRouter(context: RouterContext) {
  return createRouter({
    routeTree,
    context,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0, // React Query owns freshness; the router never caches loader data itself
    defaultPendingMs: 300, // skeletons only for loads that are actually slow…
    defaultPendingMinMs: 300, // …and never for a single frame
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
