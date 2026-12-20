/**
 * Serving the built SPA from the same container, with head injection. No repo
 * precedent — `services/web` is a Caddy image with `try_files` — so the shape
 * is stated here:
 *
 *   GET /assets/*                     serveStatic, `cache-control: public, max-age=31536000, immutable`
 *   GET /favicon.*, /robots.txt, /fonts/*   serveStatic, `public, max-age=3600`
 *   GET *                             the SPA document, `cache-control: no-cache`; head injected for
 *                                     the detail pages `headRouteOf` names. UNKNOWN ids get the plain shell
 *                                     with status 404 so crawlers do not index them (the SPA renders
 *                                     its own not-found screen; a 404 document is still a document).
 *   GET /api/* | /mcp/* | /assets/* | /fonts/*   never a document. The first two are a JSON 404 so a
 *                                     typo in an `hc` call cannot come back as HTML. The last two are
 *                                     a 404 too, and this one is NOT cosmetic: serveStatic calls next()
 *                                     on a miss, so without this arm a request for a hashed chunk that
 *                                     a deploy removed would fall through to the document and `cached`
 *                                     would stamp it `immutable` — pinning an HTML body under a `.js`
 *                                     URL in the browser and any CDN for a year. 404 + no immutable
 *                                     header lets the client re-fetch the fixed document instead.
 *
 * ROUTE ORDER in app.ts is load-bearing: the fallback is registered LAST, after
 * /healthz, /mcp/bbs, /login, /callback, /logout and /api/*, so it can never
 * shadow them and a 404 from /api/* stays JSON.
 *
 * `webDir === null` (dev) disables all of it: the Vite dev server is the origin
 * and proxies the dynamic paths here. Head injection is therefore NOT exercised
 * in dev, which is why it has its own test against a fixture index.html.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ViewerEnv } from "@herkules/oauth-client/hono";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context, Hono, MiddlewareHandler } from "hono";

import type { HeadMeta, Library } from "../library/index.ts";
import { articleId, entityKey } from "../library/index.ts";
import type { HeadTemplate } from "./head.ts";
import { WIKI, escapeAttribute, headRouteOf, loadHeadTemplate } from "./head.ts";

export interface StaticDeps {
  /** Absolute path to the built SPA, or null to disable (dev). */
  readonly webDir: string | null;
  readonly library: Library;
  /** For canonical URLs and `og:url` — the APP origin, never the platform origin. */
  readonly appOrigin: string;
}

export interface SpaHandler {
  /** Registers the asset routes and the fallback on the app, in that order. Call LAST. */
  mount(app: Hono<ViewerEnv>): void;
  /** Null when `webDir` is null. Exposed so a test can render a head without HTTP. */
  readonly template: HeadTemplate | null;
}

export const IMMUTABLE = "public, max-age=31536000, immutable";
export const SHORT_LIVED = "public, max-age=3600";

/** Prefixes the SPA fallback must refuse: a miss under any of these is a 404, never the document. */
const NEVER_A_DOCUMENT = ["/api/", "/mcp/", "/assets/", "/fonts/"];

function pageHead(path: string, title: string, description: string): HeadMeta {
  return {
    title,
    description,
    path,
    type: "website",
    image: null,
    publishedAt: null,
    author: null,
  };
}

const WIKI_DESCRIPTION = "RoboMaster 规则与资料";

/** Reads and parses `${webDir}/index.html` once. Throws at boot on a missing file or marker. */
export async function createSpaHandler(deps: StaticDeps): Promise<SpaHandler> {
  const { webDir } = deps;
  if (!webDir) return { mount: () => {}, template: null };
  const template = loadHeadTemplate(await readFile(join(webDir, "index.html"), "utf8"));

  const html = (c: Context, body: string, status: 200 | 404) =>
    c.body(body, status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
    });

  const metaFor = async (pathname: string): Promise<HeadMeta | null | "plain"> => {
    const path = pathname.replace(/\/$/, "");
    if (path === WIKI) return pageHead(path, "官方资料", WIKI_DESCRIPTION);
    if (path === "/rules") return pageHead(path, "规则答疑", "RoboMaster 规则答疑");
    const route = headRouteOf(path);
    if (route === null) return "plain";
    if (route === undefined) return null;
    switch (route.kind) {
      case "article": {
        const id = await deps.library.articleByNumber(route.id);
        return id && deps.library.head(id);
      }
      case "entity":
        return deps.library.entityHead(entityKey(route.id));
      case "resource": {
        const page = await deps.library.resourcePage(route.id);
        return page && pageHead(path, page.title, WIKI_DESCRIPTION);
      }
      case "rule": {
        const { season, number } = route;
        const rule = await deps.library.ruleAnswer(season, number);
        return (
          rule &&
          pageHead(path, `规则答疑 ${season} #${number}`, `${rule.question} 答：${rule.answer}`)
        );
      }
    }
  };

  return {
    template,
    mount(app) {
      app.use("/assets/*", cached(IMMUTABLE), serveStatic({ root: webDir }));
      for (const path of ["/favicon.*", "/robots.txt", "/fonts/*"]) {
        app.use(path, cached(SHORT_LIVED), serveStatic({ root: webDir }));
      }
      app.get("/sitemap.xml", async (c) => {
        const library = deps.library;
        const [articles, resources, rules, entities] = await Promise.all([
          library.articleIndex(),
          library.resourceCatalog(),
          library.ruleOverview(),
          library.entities({ limit: 50_000 }),
        ]);
        const answers = await Promise.all(
          rules.seasons.map(({ season }) => library.ruleSeason(season)),
        );
        const paths = [
          "/",
          WIKI,
          "/rules",
          "/kb",
          ...articles.map(({ id }) => `/article/${id}`),
          ...Object.keys(resources.updatedAt).map((id) => `${WIKI}/${id}`),
          ...answers.flat().map(({ season, number }) => `/rules/${season}/${number}`),
          ...entities.map(({ name }) => `/kb/${encodeURIComponent(name)}`),
        ];
        const origin = deps.appOrigin.replace(/\/$/, "");
        const urls = [...new Set(paths)]
          .slice(0, 50_000)
          .map((path) => `<url><loc>${escapeAttribute(origin + path)}</loc></url>`);
        return c.body(
          [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            ...urls,
            "</urlset>",
          ].join("\n"),
          200,
          { "content-type": "application/xml; charset=utf-8", "cache-control": SHORT_LIVED },
        );
      });
      // Links from before these pages took the forum's own paths.
      app.get("/articles/:id", async (c) => {
        const id = articleId(c.req.param("id"));
        const meta = id && (await deps.library.head(id));
        return meta ? c.redirect(meta.path, 308) : html(c, template.plain, 404);
      });
      app.get("/resources/:id?", (c) => {
        const id = c.req.param("id");
        return c.redirect(id ? `${WIKI}/${encodeURIComponent(id)}` : WIKI, 308);
      });
      app.get("*", async (c) => {
        const { pathname } = new URL(c.req.url);
        // `/assets/*` and `/fonts/*` land here when serveStatic misses, and a
        // missing hashed chunk is not a document. Answering 404 here also keeps
        // `cached` from stamping the shell `immutable` for a year. `/api/*` and
        // `/mcp/*` say the same thing for the RPC and MCP surfaces.
        if (NEVER_A_DOCUMENT.some((prefix) => pathname.startsWith(prefix))) {
          return c.json({ error: "not_found", error_description: "no such route" }, 404);
        }
        const meta = await metaFor(pathname);
        if (meta === "plain") return html(c, template.plain, 200);
        return meta
          ? html(c, template.render(meta, deps.appOrigin), 200)
          : html(c, template.plain, 404);
      });
    },
  };
}

/** After serveStatic answered, stamp the cache policy on its response (re-creating it when headers are immutable). */
function cached(value: string): MiddlewareHandler<ViewerEnv> {
  return async (c, next) => {
    await next();
    if (c.res.status !== 200) return;
    try {
      c.res.headers.set("cache-control", value);
    } catch {
      const copy = new Response(c.res.body, c.res);
      copy.headers.set("cache-control", value);
      c.res = copy;
    }
  };
}
