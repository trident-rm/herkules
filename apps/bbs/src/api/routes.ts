/**
 * The REST surface, in route order, and the source of `AppType` — the SPA's
 * whole type contract. No OpenAPI, no codegen: `hc<AppType>` reads this file at
 * compile time. The corpus reads among these routes are also the stable API at
 * `/api/v1` (app.ts `STABLE`, documented in API.md).
 *
 * MECHANICAL CONSTRAINTS (both verified against the compiler):
 *  1. Hono RPC infers from ONE chained expression. A route added with
 *     `api.get(...)` on a later statement compiles, runs, and is invisible to
 *     `hc`. Every route is in the single chain below and `AppType` is its type.
 *     `basePath("/api")` (mounted with `app.route("/", …)`) is what makes the
 *     RPC client's paths match the mounted paths.
 *  2. Inputs are typed ONLY through validator middleware. Parsing inside the
 *     handler (`schema.parse(c.req.query())`) leaves the RPC input as `{}`, so
 *     `api.articles.$get({ query: { scpoe: "x" } })` would compile. Every query
 *     string and path param goes through `zValidator`, and the handler reads
 *     `c.req.valid(...)`; the SPA's typo becomes a compile error, which is the
 *     point of having a typed client at all.
 *
 * ACCESS POLICY: every route is a read, except `/tokens` and `/bookmarks`, where a signed-in
 * browser manages its own. The one other side effect is `onArticleRead` after a
 * successful GET /articles/:id: a single guarded UPDATE of
 * `articles.refresh_requested_at` that queues a crawler refresh of a stale
 * article, never changes the response, and is idempotent per 24 h.
 * `oauth.guard()` protects those two, `/profiles` and `/api/me`, because knowing who you
 * are requires being someone. `/api/viewer` answers "who is looking?" with
 * 200 + null for nobody, so anonymous page loads never 401; `/api/me` answers
 * "who am I?" and is done-predicate 3's member-only route (401 anonymous).
 */
import type { Principal, ResourceAuth } from "@herkules/auth-middleware";
import type { UserInfo } from "@herkules/auth-middleware/userinfo";
import type { HonoOAuth, ViewerEnv } from "@herkules/oauth-client/hono";
import { zValidator } from "@hono/zod-validator";
import { Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { ArticleId, Cursor, Library, Viewer } from "../library/index.ts";
import { QueryError, articleId, entityKey } from "../library/index.ts";
import { MAX_GROUPS, type BookmarkKind, type Bookmarks } from "../bookmarks.ts";
import { MAX_TOKENS, type Tokens } from "../tokens.ts";
import * as s from "./schemas.ts";

export interface ApiDeps {
  readonly library: Library;
  readonly oauth: HonoOAuth;
  /** The verifier inside `oauth`, for its refusals. */
  readonly auth: ResourceAuth;
  readonly tokens: Tokens;
  readonly bookmarks: Bookmarks;
  /** Display name and avatar, fetched with the caller's own token. */
  readonly userInfo: UserInfo;
  readonly onError?: (error: Error) => void;
  /** After a successful GET /articles/:id (app.ts AppDeps). Awaited in try/catch: it never changes the response. */
  readonly onArticleRead?: (id: string) => Promise<boolean>;
}

const CONTENT_TYPES = {
  text: "text/plain; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
} as const;

const notFound = { error: "not_found", error_description: "no such row" } as const;
const ARTICLE_READ_ERROR_LOG_INTERVAL_MS = 60_000;

/** The repo's error envelope for a validation failure, instead of zValidator's default body. */
const query = <T extends z.ZodType>(schema: T) =>
  zValidator("query", schema, (result, c) =>
    result.success
      ? undefined
      : c.json({ error: "invalid_request", error_description: z.prettifyError(result.error) }, 400),
  );
/** A malformed id/name is a caller mistake (400), not a missing row (404): the row could never exist. */
const param = <T extends z.ZodType>(schema: T) =>
  zValidator("param", schema, (result, c) =>
    result.success
      ? undefined
      : c.json({ error: "invalid_request", error_description: z.prettifyError(result.error) }, 400),
  );

const body = <T extends z.ZodType>(schema: T, error_description: string) =>
  zValidator("json", schema, (result, c) =>
    result.success ? undefined : c.json({ error: "invalid_request", error_description }, 400),
  );
const nameBody = body(s.newNameBody, "name must be 1-80 printable characters");
const bookmarkBody = body(s.bookmarkBody, "invalid bookmark or group");
const bookmarkGroupBody = body(s.bookmarkGroupBody, "invalid bookmark or group");

const idParam = z.object({ id: s.articleIdParam });
const nameParam = z.object({ name: s.entityNameParam });
const resourceParam = z.object({ id: z.string().regex(/^[1-9]\d{0,18}$/) });

export function createApi(deps: ApiDeps) {
  const lib = deps.library;
  /** `null` when a forum post number names nothing we hold. */
  const ref = async (raw: string): Promise<ArticleId | null> =>
    articleId(raw) ?? (await lib.articleByNumber(raw));
  const member = deps.oauth.guard({ role: "member" });
  /** Refuses explicit credentials: no token can mint another, or reach a member's own data. */
  const browserOnly: MiddlewareHandler<ViewerEnv> = async (c, next) => {
    if (c.req.header("authorization") === undefined) return next();
    const refusal = await deps.auth.verifyToken("");
    return refusal.ok ? c.json(notFound, 404) : refusal.response;
  };
  /** Whether this site has the document a bookmark would point to. */
  const held = async (kind: BookmarkKind, target: string): Promise<boolean> => {
    switch (kind) {
      case "article":
        return !target.includes("/") && (await lib.articleByNumber(target)) !== null;
      case "document":
        return !target.includes("/") && (await lib.resourcePage(target)) !== null;
      case "rule": {
        const [season, number] = target.split("/");
        const rule = s.ruleAnswerParam.safeParse({ season, number });
        return rule.success && (await lib.ruleAnswer(rule.data.season, rule.data.number)) !== null;
      }
    }
  };
  let lastArticleReadErrorAt: number | undefined;

  const reportArticleReadError = (error: Error) => {
    if (!deps.onError) return;
    const now = Date.now();
    if (
      lastArticleReadErrorAt === undefined ||
      now < lastArticleReadErrorAt ||
      now - lastArticleReadErrorAt >= ARTICLE_READ_ERROR_LOG_INTERVAL_MS
    ) {
      lastArticleReadErrorAt = now;
      deps.onError(error);
    }
  };

  return (
    new Hono<ViewerEnv>()
      .basePath("/api")
      .use("*", deps.oauth.viewer())
      .onError((err, c) => {
        if (err instanceof QueryError) {
          return c.json({ error: err.code, error_description: err.message }, 400);
        }
        if (err instanceof HTTPException) {
          return c.json({ error: "invalid_request", error_description: err.message }, err.status);
        }
        deps.onError?.(err);
        return c.json({ error: "internal", error_description: "internal error" }, 500);
      })
      .get("/articles", query(s.articleListQuery), async (c) => {
        const q = c.req.valid("query");
        return c.json(await lib.articles({ ...q, cursor: q.cursor as Cursor | undefined }));
      })
      // Not `/articles/index`: the typed client drops a trailing `index` segment.
      .get("/article-index", async (c) => c.json({ items: await lib.articleIndex() }))
      .get("/articles/:id", param(idParam), async (c) => {
        const id = await ref(c.req.valid("param").id);
        const article = id && (await lib.article(id));
        if (!article) return c.json(notFound, 404);
        if (deps.onArticleRead) {
          try {
            await deps.onArticleRead(article.id);
          } catch (e) {
            reportArticleReadError(e as Error);
          }
        }
        return c.json(article);
      })
      .get("/articles/:id/content", param(idParam), query(s.contentQuery), async (c) => {
        const { format } = c.req.valid("query");
        const id = await ref(c.req.valid("param").id);
        const content = id && (await lib.content(id, format));
        if (!content) return c.json(notFound, 404);
        return c.body(content.body, 200, {
          "content-type": CONTENT_TYPES[content.format],
          "x-content-format": content.format,
          "x-content-type-options": "nosniff",
        });
      })
      .get("/articles/:id/ai", param(idParam), async (c) => {
        const id = await ref(c.req.valid("param").id);
        const ai = id && (await lib.ai(id));
        return ai ? c.json(ai) : c.json(notFound, 404);
      })
      // Rust serves its stored copy. This server keeps none, so it always redirects.
      .get("/images/:id/:file", async (c) => {
        const image = s.imageParam.safeParse(c.req.param());
        const { id, file } = image.data ?? {};
        const url = id && (await lib.imageUrl(id.toUpperCase()));
        if (!url || !file) return c.json(notFound, 404);
        c.header("cache-control", "no-store");
        return c.redirect(resizedImage(url, Number.parseInt(file)));
      })
      .get("/tags", async (c) => c.json(await lib.tags()))
      .get("/resources", async (c) => c.json(await lib.resourceCatalog()))
      .get("/resources/:id", param(resourceParam), async (c) => {
        const page = await lib.resourcePage(c.req.valid("param").id);
        return page ? c.json(page) : c.json(notFound, 404);
      })
      .get("/rules", async (c) => c.json(await lib.ruleOverview()))
      .get("/rules/:season", param(s.ruleSeasonParam), async (c) =>
        c.json(await lib.ruleSeason(c.req.valid("param").season)),
      )
      .get("/rules/:season/:number", param(s.ruleAnswerParam), async (c) => {
        const { season, number } = c.req.valid("param");
        const answer = await lib.ruleAnswer(season, number);
        return answer ? c.json(answer) : c.json(notFound, 404);
      })
      .get("/search", query(s.searchQuery), async (c) => {
        const q = c.req.valid("query");
        return c.json(await lib.search({ ...q, cursor: q.cursor as Cursor | undefined }));
      })
      .get("/kb/browse", query(s.kbBrowseQuery), async (c) =>
        c.json(await lib.kbBrowse(c.req.valid("query"))),
      )
      .get("/kb/entities", query(s.entityListQuery), async (c) =>
        c.json({ items: await lib.entities(c.req.valid("query")) }),
      )
      .get("/kb/entities/:name", param(nameParam), async (c) => {
        const detail = await lib.entity(entityKey(c.req.valid("param").name));
        return detail ? c.json(detail) : c.json(notFound, 404);
      })
      .get("/status", async (c) => c.json(await lib.status()))
      .get("/viewer", async (c) =>
        c.json({ viewer: await viewerOf(c.var.principal, deps.userInfo) }),
      )
      .use("/tokens/*", browserOnly)
      .use("/bookmarks/*", browserOnly)
      .use("/profiles/*", browserOnly)
      .get("/tokens", member, async (c) =>
        c.json({ items: await deps.tokens.list(c.var.principal.subject) }),
      )
      .post("/tokens", member, nameBody, async (c) => {
        const made = await deps.tokens.create(c.var.principal.subject, c.req.valid("json").name);
        if (!made) {
          const error_description = `a member can have ${MAX_TOKENS} tokens`;
          return c.json({ error: "too_many_tokens", error_description }, 409);
        }
        return c.json(made, 201);
      })
      .delete("/tokens/:id", member, async (c) => {
        const id = s.uuidParam.safeParse(c.req.param());
        const revoked =
          id.success && (await deps.tokens.revoke(c.var.principal.subject, id.data.id));
        return revoked ? c.body(null, 204) : c.json(notFound, 404);
      })
      .get("/bookmarks", member, async (c) =>
        c.json(await deps.bookmarks.list(c.var.principal.subject)),
      )
      // Every write answers with the new state, so the browser never shows a stale copy.
      .put("/bookmarks", member, bookmarkBody, async (c) => {
        const item = c.req.valid("json");
        if (item.groups.length > 0 && !(await held(item.kind, item.target))) {
          return c.json(notFound, 404);
        }
        await deps.bookmarks.save(c.var.principal.subject, item);
        return c.json(await deps.bookmarks.list(c.var.principal.subject));
      })
      .post("/bookmarks/groups", member, nameBody, async (c) => {
        const owner = c.var.principal.subject;
        if (!(await deps.bookmarks.createGroup(owner, c.req.valid("json").name))) {
          const error_description = `a member can have ${MAX_GROUPS} groups`;
          return c.json({ error: "too_many_groups", error_description }, 409);
        }
        return c.json(await deps.bookmarks.list(owner));
      })
      .patch("/bookmarks/groups/:id", member, bookmarkGroupBody, async (c) => {
        const owner = c.var.principal.subject;
        const id = s.uuidParam.safeParse(c.req.param());
        const outcome = id.success
          ? await deps.bookmarks.updateGroup(owner, id.data.id, c.req.valid("json"))
          : "missing";
        if (outcome === "missing") return c.json(notFound, 404);
        if (outcome === "taken") {
          const error_description = "another group has that name";
          return c.json({ error: "name_taken", error_description }, 409);
        }
        return c.json(await deps.bookmarks.list(owner));
      })
      .delete("/bookmarks/groups/:id", member, async (c) => {
        const owner = c.var.principal.subject;
        const id = s.uuidParam.safeParse(c.req.param());
        const deleted = id.success && (await deps.bookmarks.deleteGroup(owner, id.data.id));
        return deleted ? c.json(await deps.bookmarks.list(owner)) : c.json(notFound, 404);
      })
      .get("/profiles/:id", member, async (c) => {
        const id = s.memberParam.safeParse(c.req.param());
        if (!id.success) return c.json(notFound, 404);
        let profile;
        try {
          profile = await deps.userInfo.member(c.var.principal.token, id.data.id);
        } catch (cause) {
          return deps.auth.deny.unavailable(cause) as never;
        }
        if (!profile) return c.json(notFound, 404);
        const { displayName, avatarUrl } = profile;
        const shared = await deps.bookmarks.published(id.data.id);
        return c.json({ id: id.data.id, displayName, avatarUrl, ...shared });
      })
      .get("/me", member, async (c) => c.json(await viewerOf(c.var.principal, deps.userInfo)))
  );
}

/** The forum's own storage, which resizes on request. `rust/src/images.rs` keeps the same list. */
const RESIZING_HOSTS = [
  "hz-rm-bbs-web-prod.oss-cn-hangzhou.aliyuncs.com",
  "bbs-web-static.robomaster.com",
  "test-bbs-web-static.robomaster.com",
];

function resizedImage(original: string, width: number): string {
  const url = URL.parse(original);
  if (!url || !RESIZING_HOSTS.includes(url.host)) return original;
  const process = `x-oss-process=image/resize,w_${width}/format,webp`;
  url.search = url.search ? `${url.search}&${process}` : process;
  return url.href;
}

/** What `hc<AppType>` is instantiated with in the SPA. Exported as a type only. */
export type AppType = ReturnType<typeof createApi>;

/**
 * Principal -> Viewer. The archive knows a `sub` and a role; display name and
 * avatar come from `GET /auth/api/users/:id` with the caller's OWN token. This
 * app never holds a credential for user data, and a banned user's token is
 * refused there. A user-info outage
 * degrades to id + role rather than failing the request. `undefined` -> null.
 */
export async function viewerOf(
  principal: Principal | undefined,
  userInfo: UserInfo,
): Promise<Viewer | null> {
  if (!principal) return null;
  const m = await userInfo.member(principal.token, principal.subject).catch(() => undefined);
  return {
    id: principal.subject,
    role: principal.role,
    displayName: m?.displayName ?? principal.subject,
    avatarUrl: m?.avatarUrl ?? null,
  };
}
