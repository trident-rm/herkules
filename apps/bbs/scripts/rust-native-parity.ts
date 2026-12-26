/** Native REST/MCP/OAuth differential checks. Uses the caller's disposable fixture DB,
 * a loopback fake issuer and an ephemeral Rust child. All processes close in finally.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { serve } from "@hono/node-server";
import { apiResource, mcpResource } from "@herkules/auth-middleware";
import { createUserInfo } from "@herkules/auth-middleware/userinfo";
import { createOAuthClient } from "@herkules/oauth-client";
import { honoOAuth } from "@herkules/oauth-client/hono";
import { createSealer } from "@herkules/oauth-client/testing";
import { safePath, createCookieJar } from "@herkules/oauth-client/testing";
import { absorbCookies, createFakeIssuer } from "@herkules/oauth-client/testing";
import type { Library } from "../src/library/index.ts";
import { createApp, type AppDeps } from "../src/app.ts";
import { createSpaHandler } from "../src/spa/static.ts";
import { connect, fetchVia, legacyCall } from "../tests/helpers.ts";
import { ID } from "../tests/seed.ts";
import type { BbsDb } from "../src/db/index.ts";
import { sql, eq } from "drizzle-orm";
import { withRustReads } from "../src/library/rust.ts";
import { entityKey, type ArticleId } from "../src/library/types.ts";
import { articles, bookmarkGroups, resourceCatalog, resourcePages } from "../src/db/schema.ts";
import { createBookmarks, type BookmarkState } from "../src/bookmarks.ts";
import { createTokens } from "../src/tokens.ts";

export async function nativeParity(databaseUrl: string, library: Library, db: BbsDb, root: string) {
  const appOrigin = "https://bbs.example";
  const clientSecret = "native-test-secret-".padEnd(48, "x");
  const cookieSecret = "native-cookie-".padEnd(48, "x");
  let offline = false;
  let disabled = "";
  let jwksCalls = 0;
  let fake: Awaited<ReturnType<typeof createFakeIssuer>>;
  const issuerServer = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      if (offline) return new Response("offline", { status: 503 });
      if (new URL(request.url).pathname === "/auth/jwks") jwksCalls++;
      if (new URL(request.url).pathname === "/auth/internal/bbs-membership") {
        assert.equal(request.headers.get("authorization"), `Bearer ${clientSecret}`);
        const { ids } = (await request.json()) as { ids: string[] };
        return Response.json({ users: ids.map((id) => ({ id, enabled: id !== disabled })) });
      }
      if (new URL(request.url).pathname === "/auth/api/users/nobody")
        return Response.json({ error: "not_found" }, { status: 404 });
      if (new URL(request.url).pathname.startsWith("/auth/api/users/"))
        return Response.json({
          id: "native-user",
          displayName: "Native tester",
          avatarUrl: "",
          githubId: "test",
        });
      return fake.fetch(request);
    },
  });
  await once(issuerServer, "listening");
  const address = issuerServer.address();
  assert.ok(address && typeof address !== "string");
  const publicOrigin = `http://127.0.0.1:${address.port}`;
  const issuer = `${publicOrigin}/auth`;
  const api = `${publicOrigin}/api/bbs`;
  const mcp = `${publicOrigin}/mcp/bbs`;
  fake = await createFakeIssuer({
    issuer,
    resource: api,
    client: { id: "bbs", secret: clientSecret, redirectUri: `${appOrigin}/callback` },
  });
  const outbound: typeof fetch = (input, init) => fetch(input, init);
  const verifier = apiResource({
    issuer,
    resource: api,
    jwksUrl: `${issuer}/jwks`,
    fetch: outbound,
  });
  const oauth = createOAuthClient({
    auth: verifier,
    client: { id: "bbs", secret: clientSecret },
    origin: appOrigin,
    cookieSecret,
    issuerInternal: issuer,
    fetch: outbound,
  });
  const appDeps: AppDeps = {
    library,
    oauth: honoOAuth(oauth, {
      onLoginFailure: (f, c) =>
        c.redirect(`/account?login_error=${encodeURIComponent(f.error)}`, 303),
    }),
    auth: verifier,
    tokens: createTokens({
      db,
      membershipUrl: `${issuer}/internal/bbs-membership`,
      secret: clientSecret,
      fetch: outbound,
    }),
    bookmarks: createBookmarks(db),
    mcp: mcpResource({ issuer, resource: mcp, jwksUrl: `${issuer}/jwks`, fetch: outbound }),
    userInfo: createUserInfo({ baseUrl: publicOrigin }),
    spa: await createSpaHandler({
      webDir: resolve(root, "apps/bbs/dist/client"),
      library,
      appOrigin,
    }),
    appOrigin,
    ping: async () => {},
  };
  const node = createApp(appDeps);
  const child = spawn(resolve(root, "target/debug/herkules-bbs"), [], {
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      APP_ORIGIN: appOrigin,
      PUBLIC_ORIGIN: publicOrigin,
      AUTH_INTERNAL_URL: publicOrigin,
      BBS_CLIENT_SECRET: clientSecret,
      BBS_COOKIE_SECRET: cookieSecret,
      BBS_RUST_LISTEN: "127.0.0.1:0",
      WEB_DIR: resolve(root, "apps/bbs/dist/client"),
      RUST_LOG: "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let checks = 0;
  try {
    const origin = await new Promise<string>((accept, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Native Rust startup timed out")), 15000);
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Native Rust exited ${code}`));
      });
      child.stdout!.on("data", (b: Buffer) => {
        output += stripVTControlCharacters(b.toString());
        const match = /address=127\.0\.0\.1:(\d+)/.exec(output);
        if (match) {
          clearTimeout(timer);
          accept(`http://127.0.0.1:${match[1]}`);
        }
      });
      child.stderr!.on("data", (b: Buffer) => process.stderr.write(b));
    });
    const rustRequest = (path: string, init?: RequestInit) =>
      fetch(`${origin}${path}`, { ...init, redirect: "manual" });
    const testable = {
      request: ((input: string | Request, init?: RequestInit) => {
        const u = new URL(typeof input === "string" ? input : input.url, appOrigin);
        return rustRequest(u.pathname + u.search, init);
      }) as typeof node.app.request,
    };
    const nodeFetch = fetchVia(node.app);
    const edgeHeader = "cloudflare-cdn-cache-control";
    for (const path of ["/api/article-index", "/api/resources", "/api/rules"]) {
      const response = await rustRequest(path);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get(edgeHeader), "public, max-age=60, must-revalidate");
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.has("set-cookie"), false);
      for (const headers of [
        { cookie: "test=1" },
        { cookie: "" },
        { authorization: "" },
        { authorization: "Bearer invalid" },
      ]) {
        const privateRead = await rustRequest(path, { headers });
        assert.equal(privateRead.headers.has(edgeHeader), false);
        if (headers.authorization) assert.equal(privateRead.status, 401);
      }
      assert.equal((await rustRequest(path + "?q=1")).headers.has(edgeHeader), false);
      assert.equal((await rustRequest(path, { method: "HEAD" })).headers.has(edgeHeader), false);
      checks++;
    }
    for (const path of [
      "/api/viewer",
      "/api/status",
      "/api/rules/2027/3",
      "/api/resources/123",
      "/api/v1/rules",
      "/api/bookmarks",
    ]) {
      assert.equal((await rustRequest(path)).headers.has(edgeHeader), false, path);
      checks++;
    }
    const paths = [
      "/api/articles?limit=2",
      `/api/articles/${ID.A}`,
      `/api/articles/${ID.A}/ai`,
      `/api/articles/${ID.PENDING}`,
      "/api/search?q=PID&limit=2",
      "/api/kb/browse?domain=控制",
      "/api/kb/entities?limit=2",
      "/api/kb/entities/PID",
      "/api/tags",
      "/api/viewer",
    ];
    for (const path of paths) {
      const a = await rustRequest(path);
      const b = await node.app.request(path);
      assert.equal(a.status, b.status, path);
      assert.deepEqual(await a.json(), await b.json(), path);
      checks++;
    }
    // Delegation must work with native auth enabled, including literal "key"
    // collisions and Unicode keys whose lowercase expansion is not idempotent.
    const delegated = withRustReads(library, { origin });
    await db.execute(
      sql`INSERT INTO kb_entities (key, name, article_count, updated_at) VALUES ('key', 'key', 1, now()), (${entityKey("İ")}, 'İ', 1, now())`,
    );
    await db.execute(
      sql`INSERT INTO article_entities (article_id, entity_key) VALUES (${ID.A}, 'key'), (${ID.A}, ${entityKey("İ")})`,
    );
    try {
      for (const name of ["PID", "İ", "key", "missing entity"]) {
        const key = entityKey(name);
        assert.deepEqual(
          await delegated.entity(key),
          await library.entity(key),
          `native adapter entity ${name}`,
        );
        checks++;
        assert.deepEqual(
          await delegated.entityHead(key),
          await library.entityHead(key),
          `native adapter entity head ${name}`,
        );
        checks++;
      }
    } finally {
      await db.execute(
        sql`DELETE FROM article_entities WHERE entity_key IN ('key', ${entityKey("İ")})`,
      );
      await db.execute(sql`DELETE FROM kb_entities WHERE key IN ('key', ${entityKey("İ")})`);
    }
    for (const format of ["text", "markdown", "html"]) {
      const path = `/api/articles/${ID.A}/content?format=${format}`;
      const a = await rustRequest(path);
      const b = await node.app.request(path);
      for (const h of ["content-type", "x-content-format", "x-content-type-options"])
        assert.equal(a.headers.get(h), b.headers.get(h), h);
      assert.equal(await a.text(), await b.text());
      checks++;
    }
    for (const path of [
      "/api/search?q=%22%22",
      "/api/articles?cursor=bad",
      "/api/articles/not-id",
      "/api/kb/entities?limit=-1",
      "/api/search?q=",
      "/api/articles?scope=oops",
    ]) {
      const a = await rustRequest(path);
      const b = await node.app.request(path);
      assert.equal(a.status, b.status, path);
      assert.equal(
        ((await a.json()) as { error: string }).error,
        ((await b.json()) as { error: string }).error,
        path,
      );
      checks++;
    }
    const token = await fake.mint({ audience: api, subject: "native-user" });
    const mcpToken = await fake.mint({ audience: mcp, subject: "native-user" });
    const proxy = createApp({ ...appDeps, nativeRustOrigin: origin });
    try {
      const response = await proxy.app.request("/api/articles?limit=2");
      assert.deepEqual(
        await response.json(),
        await (await rustRequest("/api/articles?limit=2")).json(),
      );
      checks++;
      assert.equal((await proxy.app.request("/")).status, 200, "Node still serves the feed SPA");
      checks++;
      const signed = await fake.signIn(proxy.app, { subject: "native-user", next: "/account" });
      const viewer = await proxy.app.request("/api/me", { headers: { cookie: signed.cookie } });
      assert.equal(viewer.status, 200, "OAuth cookies survive the native proxy");
      assert.equal(((await viewer.json()) as { id: string }).id, "native-user");
      checks++;
      const viaProxy = fetchVia(proxy.app);
      const sdk = await connect(mcp, mcpToken, (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("host", new URL(publicOrigin).host);
        headers.set("transfer-encoding", "chunked");
        headers.set("connection", "keep-alive, x-hop-test");
        headers.set("x-hop-test", "connection-specific");
        return viaProxy(input, { ...init, headers });
      });
      try {
        assert.equal((await sdk.listTools()).tools.length, 14);
        checks++;
      } finally {
        await sdk.close();
      }
      assert.equal(
        (
          await proxy.app.request("/logout", { method: "POST", headers: { cookie: signed.cookie } })
        ).headers.getSetCookie().length,
        2,
      );
      checks++;
    } finally {
      await proxy.close();
    }

    for (const path of ["/api/me", "/api/viewer", "/api/articles?limit=1"]) {
      for (const authorization of [
        undefined,
        `Bearer ${token}`,
        `Bearer ${mcpToken}`,
        "Bearer junk",
        "DPoP x",
        "Bearer",
      ]) {
        const init = { headers: authorization ? { authorization } : {} };
        const a = await rustRequest(path, init);
        const b = await node.app.request(path, init);
        assert.equal(a.status, b.status, `${path} auth`);
        assert.deepEqual(await a.json(), await b.json());
        assert.equal(a.headers.get("www-authenticate"), b.headers.get("www-authenticate"));
        checks++;
      }
    }
    for (const badToken of [
      undefined,
      token,
      "garbage",
      await fake.mint({ audience: mcp, role: null }),
      await fake.mint({ audience: mcp, expiresIn: -120 }),
      await fake.mint({ audience: mcp, claims: { cnf: {} } }),
      await fake.mint({ audience: mcp, typ: "JWT" }),
      await fake.mint({ audience: mcp, signWith: "foreign" }),
    ]) {
      const a = await legacyCall(`${origin}/mcp/bbs`, badToken, fetch, "tools/list");
      const b = await legacyCall(mcp, badToken, nodeFetch, "tools/list");
      assert.equal(a.status, b.status);
      assert.equal(a.headers.get("www-authenticate"), b.headers.get("www-authenticate"));
      assert.deepEqual(await a.json(), await b.json());
      checks++;
    }
    const evilOrigin = await legacyCall(
      `${origin}/mcp/bbs`,
      mcpToken,
      (input, init) =>
        fetch(input, {
          ...init,
          headers: {
            ...Object.fromEntries(new Headers(init?.headers)),
            origin: "https://evil.example",
          },
        }),
      "tools/list",
    );
    assert.equal(evilOrigin.status, 403);
    checks++;
    for (const [browserOrigin, status] of [
      [appOrigin, 200],
      [`${appOrigin}:443`, 200],
      [`${appOrigin}:444`, 403],
      [publicOrigin, 200],
      [new URL(publicOrigin).origin.replace(/:\d+$/, ":1"), 403],
    ] as const) {
      const response = await legacyCall(
        `${origin}/mcp/bbs`,
        mcpToken,
        (input, init) =>
          fetch(input, {
            ...init,
            headers: { ...Object.fromEntries(new Headers(init?.headers)), origin: browserOrigin },
          }),
        "tools/list",
      );
      assert.equal(response.status, status, `MCP origin ${browserOrigin}`);
      checks++;
    }

    // API tokens and /api/v1: either server honours what the other created.
    const nodeRequest = (path: string, init?: RequestInit) => node.app.request(path, init);
    const servers = [rustRequest, nodeRequest];
    const same = async (path: string, init?: RequestInit) => {
      const [a, b] = await Promise.all([rustRequest(path, init), nodeRequest(path, init)]);
      const at = `${init?.method ?? "GET"} ${path}`;
      assert.equal(a.status, b.status, at);
      for (const name of ["www-authenticate", "content-type", "x-content-format"])
        assert.equal(a.headers.get(name), b.headers.get(name), `${at} ${name}`);
      assert.deepEqual(await a.text().then(body), await b.text().then(body), at);
      checks++;
      return a.status;
    };
    const { cookie: session } = await fake.signIn(node.app, { subject: "native-user" });
    const post = (value: string, headers: Record<string, string> = { cookie: session }) => ({
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: value,
    });
    const secrets: string[] = [];
    for (const request of servers) {
      const made = await request("/api/tokens", post('{"name":" laptop "}'));
      assert.equal(made.status, 201);
      const answer = (await made.json()) as { token: Record<string, unknown>; secret: string };
      assert.deepEqual(Object.keys(answer.token).sort(), [
        "createdAt",
        "id",
        "lastUsedAt",
        "name",
        "prefix",
      ]);
      assert.equal(answer.token.name, "laptop");
      assert.equal(answer.token.prefix, answer.secret.slice(0, 10));
      secrets.push(answer.secret);
      checks++;
    }
    assert.equal(await same("/api/tokens", { headers: { cookie: session } }), 200);
    assert.equal(await same("/api/tokens"), 401);
    assert.equal(await same("/api/tokens", post('{"name":"x"}', {})), 401);
    for (const credential of [token, secrets[0]!, "junk"]) {
      const headers = { cookie: session, authorization: `Bearer ${credential}` };
      assert.equal(await same("/api/tokens", { headers }), 401);
      assert.equal(await same("/api/tokens", post('{"name":"x"}', headers)), 401);
    }
    for (const bad of ['{"name":" "}', `{"name":"${"x".repeat(81)}"}`, '{"name":"a\\nb"}', "{}"]) {
      assert.equal(await same("/api/tokens", post(bad)), 400);
    }
    for (const request of servers) {
      assert.equal((await request("/api/tokens", post("{"))).status, 400);
      checks++;
    }
    const v1 = [
      "/articles?limit=2",
      `/articles/${ID.A}`,
      `/articles/${ID.A}/content?format=markdown`,
      `/articles/${ID.A}/ai`,
      `/articles/${ID.PENDING}`,
      "/search?q=PID&limit=2",
      "/tags",
      "/kb/browse?domain=控制",
      "/kb/entities?limit=2",
      "/kb/entities/PID",
      "/resources",
      "/resources/1",
      "/rules",
      "/rules/2027",
      "/rules/2027/3",
      "/rules/2027/99",
      "/article-index",
      "/viewer",
      "/me",
      "/tokens",
      "/nothing",
    ];
    for (const path of v1) {
      for (const secret of secrets) {
        await same(`/api/v1${path}`, { headers: { authorization: `Bearer ${secret}` } });
      }
    }
    for (const headers of [
      {},
      { cookie: session },
      { authorization: `Bearer ${token}` },
      { authorization: `Bearer ${mcpToken}` },
      { authorization: `Bearer rmw_${"x".repeat(43)}` },
      { authorization: `bearer ${secrets[0]}` },
    ]) {
      await same("/api/v1/tags", { headers });
      await same("/api/v1/nothing", { headers });
    }
    for (const request of servers) {
      const { cookie } = await fake.signIn(node.app, { subject: "leaver" });
      const made = await request("/api/tokens", post('{"name":"old"}', { cookie }));
      const { secret } = (await made.json()) as { secret: string };
      const headers = { authorization: `Bearer ${secret}` };
      disabled = "leaver";
      assert.equal((await request("/api/v1/tags", { headers })).status, 401, "disabled member");
      disabled = "";
      checks++;
    }
    {
      const { cookie } = await fake.signIn(node.app, { subject: "unseen" });
      const made = await nodeRequest("/api/tokens", post('{"name":"x"}', { cookie }));
      const { secret } = (await made.json()) as { secret: string };
      offline = true;
      assert.equal(
        await same("/api/v1/tags", { headers: { authorization: `Bearer ${secret}` } }),
        503,
      );
      const call = (url: string, via: typeof fetch) => legacyCall(url, secret, via, "tools/list");
      const a = await call(`${origin}/mcp/bbs`, fetch);
      const b = await call(mcp, nodeFetch);
      offline = false;
      assert.equal(a.status, 503);
      assert.equal(b.status, 503);
      assert.deepEqual(await a.json(), await b.json());
      checks++;
    }

    // Bookmarks. Each write runs on one server and then the other, and must answer the same.
    const number = (await library.article(ID.A as ArticleId))!.sourceArticleId;
    const write = async (method: string, path: string, value?: unknown, cookie = session) => {
      const answers = [];
      for (const request of servers) {
        const response = await request(`/api/bookmarks${path}`, {
          method,
          headers: { "content-type": "application/json", cookie },
          ...(value === undefined ? {} : { body: JSON.stringify(value) }),
        });
        answers.push({ status: response.status, body: await response.text().then(body) });
      }
      assert.deepEqual(answers[0], answers[1], `${method} ${path} ${JSON.stringify(value)}`);
      checks++;
      return answers[0]! as { status: number; body: BookmarkState };
    };
    const own = { headers: { cookie: session } };
    await write("POST", "/groups", { name: " 电控 " });
    const { groups } = (await write("POST", "/groups", { name: "待读" })).body;
    assert.deepEqual(
      groups.map((group) => group.name),
      ["电控", "待读"],
    );
    const [a, b] = groups.map((group) => group.id) as [string, string];
    const article = { kind: "article", target: number, note: " 第二节 " };
    for (const [value, status] of [
      [{ ...article, groups: [a, b] }, 200],
      [{ ...article, note: "", groups: [a, b] }, 200],
      [{ ...article, groups: [b, randomUUID()] }, 200],
      [{ ...article, groups: [] }, 200],
      [{ ...article, groups: [a, b] }, 200],
      [{ kind: "rule", target: "2027/3", note: "", groups: [b] }, 200],
      [{ kind: "rule", target: "2027/99", note: "", groups: [b] }, 404],
      [{ kind: "rule", target: "2027", note: "", groups: [b] }, 404],
      [{ kind: "rule", target: "2027/9999999999", note: "", groups: [b] }, 404],
      [{ kind: "document", target: "404", note: "", groups: [b] }, 404],
      [{ ...article, target: "2027/3", groups: [b] }, 404],
      [{ ...article, target: "0", groups: [b] }, 400],
      [{ ...article, kind: "entity", groups: [b] }, 400],
      [{ ...article, note: "a\nb", groups: [b] }, 400],
      [{ ...article, note: "x".repeat(501), groups: [b] }, 400],
      [{ ...article, groups: ["x"] }, 400],
      [{ ...article, groups: Array(51).fill(a) }, 400],
      [article, 400],
    ] as const) {
      assert.equal((await write("PUT", "", value)).status, status, JSON.stringify(value));
    }
    for (const [value, status] of [
      [{ public: true }, 200],
      [{ name: " 电控 2 " }, 200],
      [{ name: null, public: null }, 200],
      [{}, 200],
      [{ name: "待读" }, 409],
      [{ name: "" }, 400],
      [{ public: 1 }, 400],
    ] as const) {
      assert.equal((await write("PATCH", `/groups/${a}`, value)).status, status);
    }
    assert.equal((await write("PATCH", `/groups/${randomUUID()}`, { name: "待读" })).status, 404);
    assert.equal((await write("PATCH", "/groups/x", {})).status, 404);
    assert.equal((await write("POST", "/groups", { name: "a\nb" })).status, 400);
    const { cookie: other } = await fake.signIn(node.app, { subject: "other-user" });
    assert.equal((await write("PATCH", `/groups/${a}`, { public: false }, other)).status, 404);
    assert.equal((await write("DELETE", `/groups/${a}`, undefined, other)).status, 404);
    assert.deepEqual((await write("PUT", "", { ...article, groups: [a] }, other)).body.items, []);
    assert.equal(await same("/api/bookmarks", own), 200);
    assert.equal(await same("/api/profiles/native-user", own), 200);
    assert.equal(await same("/api/profiles/other-user", own), 200);
    for (const id of ["nobody", "a%2Fb", "x".repeat(65)])
      assert.equal(await same(`/api/profiles/${id}`, own), 404);
    for (const path of ["/api/bookmarks", "/api/profiles/native-user"]) {
      assert.equal(await same(path), 401);
      const headers = { cookie: session, authorization: `Bearer ${token}` };
      assert.equal(await same(path, { headers }), 401);
      await same(path.replace("/api/", "/api/v1/"), own);
    }
    assert.equal(
      await same("/api/bookmarks", {
        headers: { cookie: session, "sec-fetch-site": "cross-site" },
      }),
      200,
    );
    const crossSite = { cookie: session, "sec-fetch-site": "cross-site" };
    assert.equal(await same("/api/bookmarks/groups", post('{"name":"x"}', crossSite)), 401);
    offline = true;
    assert.equal(await same("/api/profiles/native-user", own), 503);
    offline = false;
    for (let i = 0; i < 48; i++)
      await db.insert(bookmarkGroups).values({ userId: "native-user", name: `g${i}` });
    assert.equal((await write("POST", "/groups", { name: "one more" })).status, 409);
    for (const [request, id] of [
      [rustRequest, a],
      [nodeRequest, b],
    ] as const) {
      const gone = await request(`/api/bookmarks/groups/${id}`, { method: "DELETE", ...own });
      assert.equal(gone.status, 200);
      const left = (await gone.json()) as BookmarkState;
      assert.equal(left.items.length, id === a ? 2 : 0);
      checks++;
    }
    await db.delete(bookmarkGroups);

    const at = new Date("2026-10-01T17:00:00Z");
    const tree = [
      { id: "1", title: "规则手册", children: [{ id: "2", title: "V1.0", children: [] }] },
    ];
    const [catalogBefore] = await db.select().from(resourceCatalog);
    await db
      .insert(resourceCatalog)
      .values({ id: 1, tree, syncedAt: at })
      .onConflictDoUpdate({ target: resourceCatalog.id, set: { tree } });
    await db.insert(resourcePages).values({
      id: "2",
      title: "V1.0",
      html: "<h1>比赛规则</h1><p>机器人<b>重量</b>上限🤖</p><ul><li>一</li><li>二</li></ul>",
      attachments: [{ name: "规则手册.pdf", url: "https://cdn.example/1.pdf" }],
      updatedAt: at,
    });
    // An API token opens the MCP server as well as an OAuth token does.
    const rustClient = await connect(`${origin}/mcp/bbs`, secrets[1], fetch);
    const nodeClient = await connect(mcp, secrets[0], nodeFetch);
    try {
      assert.deepEqual(await rustClient.listTools(), await nodeClient.listTools());
      checks++;
      assert.deepEqual(
        await rustClient.listResourceTemplates(),
        await nodeClient.listResourceTemplates(),
      );
      checks++;
      assert.deepEqual(await rustClient.listResources(), await nodeClient.listResources());
      checks++;
      const calls = [
        { name: "search_articles", arguments: { query: " " } },
        { name: "search_articles", arguments: { query: "x".repeat(201) } },
        { name: "list_articles", arguments: { tag: "x".repeat(121) } },
        { name: "search_kb", arguments: { query: "x".repeat(201), domain: "x".repeat(65) } },
        { name: "list_entities", arguments: { query: "x".repeat(121) } },
        { name: "list_articles", arguments: { limit: 2 } },
        { name: "list_articles", arguments: { tag: "硬件/机器人硬件", limit: 1 } },
        { name: "list_articles", arguments: { cursor: "bad" } },
        { name: "search_articles", arguments: { query: "PID" } },
        { name: "search_articles", arguments: { query: '""' } },
        { name: "get_article", arguments: { id: ID.A } },
        {
          name: "get_article",
          arguments: {
            id: ID.A.toLowerCase(),
            include: ["content", "overview", "kb", "images", "links"],
            format: "markdown",
            max_chars: 8,
            offset: 1,
          },
        },
        { name: "get_article", arguments: { id: "bad" } },
        { name: "get_overview", arguments: { id: ID.A } },
        { name: "get_overview", arguments: { id: ID.C } },
        { name: "get_kb", arguments: { id: ID.A } },
        { name: "search_kb", arguments: { domain: "控制", limit: 2 } },
        { name: "list_entities", arguments: {} },
        { name: "get_entity", arguments: { name: "PID", compact: false } },
        { name: "get_entity", arguments: { name: "missing" } },
        { name: "list_tags", arguments: {} },
        { name: "library_status", arguments: {} },
        { name: "get_article", arguments: { id: number } },
        { name: "get_kb", arguments: { id: number } },
        { name: "get_article", arguments: { id: "999999999" } },
        { name: "search_rules", arguments: { query: "尺寸" } },
        { name: "search_rules", arguments: { query: "尺寸 复旦", season: 2026, limit: 1 } },
        { name: "search_rules", arguments: { query: "ｕｎｉｖｅｒｓｉｔｙ" } },
        { name: "search_rules", arguments: { query: "%" } },
        { name: "search_rules", arguments: { query: " " } },
        { name: "get_rule", arguments: { season: 2027, number: 3 } },
        { name: "get_rule", arguments: { season: 2027, number: 99 } },
        { name: "list_documents", arguments: {} },
        { name: "get_document", arguments: { id: "2" } },
        { name: "get_document", arguments: { id: "2", max_chars: 6, offset: 3 } },
        { name: "get_document", arguments: { id: "404" } },
        { name: "get_document", arguments: { id: "x" } },
      ];
      for (const call of calls) {
        assert.deepEqual(
          await rustClient.callTool(call),
          await nodeClient.callTool(call),
          call.name,
        );
        checks++;
      }
      for (const uri of [
        `rm://articles/${ID.A}`,
        `rm://articles/${number}`,
        `rm://articles/${ID.A}/overview`,
        `rm://articles/${ID.A}/kb`,
      ]) {
        const a = await rustClient.readResource({ uri });
        const b = await nodeClient.readResource({ uri });
        // JSON object key order is immaterial inside resource JSON text.
        if (a.contents[0]?.mimeType === "application/json") {
          const av = a.contents[0] as { text: string };
          const bv = b.contents[0] as { text: string };
          assert.deepEqual(JSON.parse(av.text), JSON.parse(bv.text));
          av.text = bv.text;
        }
        assert.deepEqual(a, b);
        checks++;
      }
      for (const call of [
        { name: "list_articles", arguments: { limit: 0 } },
        { name: "get_article", arguments: {} },
        { name: "search_rules", arguments: { query: "x", season: 0 } },
        { name: "get_rule", arguments: { season: 2027 } },
        { name: "get_article", arguments: { id: ID.A, include: ["bad"] } },
      ]) {
        await assert.rejects(() => rustClient.callTool(call));
        checks++;
      }
    } finally {
      await rustClient.close();
      await nodeClient.close();
      await db.delete(resourcePages).where(eq(resourcePages.id, "2"));
      await db.delete(resourceCatalog);
      if (catalogBefore) await db.insert(resourceCatalog).values(catalogBefore);
    }
    assert.ok(jwksCalls <= 3, `JWKS cached, got ${jwksCalls}`);
    checks++;
    // Login both directions verifies Node <-> Rust cookie interoperability.
    for (const app of [node.app, testable]) {
      const signed = await fake.signIn(app, { subject: "native-user", next: "/kb" });
      assert.equal(signed.location, "/kb");
      for (const request of [
        rustRequest,
        (path: string, init?: RequestInit) => node.app.request(path, init),
      ]) {
        const r = await request("/api/me", { headers: { cookie: signed.cookie } });
        assert.equal(r.status, 200);
        assert.equal(((await r.json()) as { id: string }).id, "native-user");
        checks++;
      }
    }
    const unicodeLogin = await fake.signIn(testable, {
      subject: "native-user",
      next: "/kb?query=机械",
    });
    assert.equal(unicodeLogin.location, "/kb?query=%E6%9C%BA%E6%A2%B0");
    checks++;
    const expiredLoginCookie = (
      await jarForTests(cookieSecret).writeLogin({
        attempts: [
          {
            state: "expired",
            codeVerifier: "verifier",
            next: safePath("/"),
            issuedAt: Date.now() - 600001,
          },
        ],
      })
    ).split(";")[0]!;
    const oldCallback = await rustRequest("/callback?state=expired&code=unused", {
      headers: { cookie: expiredLoginCookie },
    });
    assert.equal(oldCallback.headers.get("location"), "/account?login_error=invalid_state");
    checks++;
    const start1 = await rustRequest("/login?next=//evil.example");
    const cookie1 = absorbCookies("", start1);
    const u1 = new URL(start1.headers.get("location")!);
    assert.equal(u1.searchParams.get("resource"), api);
    assert.equal(u1.searchParams.get("code_challenge_method"), "S256");
    const start2 = await rustRequest("/login?next=/tags", { headers: { cookie: cookie1 } });
    const cookie2 = absorbCookies(cookie1, start2);
    const back1 = (await fake.fetch(u1)).headers.get("location")!;
    const done1 = await rustRequest(new URL(back1).pathname + new URL(back1).search, {
      headers: { cookie: cookie2 },
    });
    assert.equal(done1.headers.get("location"), "/");
    const after1 = absorbCookies(cookie2, done1);
    const replay = await rustRequest(new URL(back1).pathname + new URL(back1).search, {
      headers: { cookie: after1 },
    });
    assert.equal(replay.headers.get("location"), "/account?login_error=invalid_state");
    checks++;
    const back2 = (await fake.fetch(start2.headers.get("location")!)).headers.get("location")!;
    const done2 = await rustRequest(new URL(back2).pathname + new URL(back2).search, {
      headers: { cookie: after1 },
    });
    assert.equal(done2.headers.get("location"), "/tags");
    checks++;
    const jar = jarForTests(cookieSecret);
    const wrongCookie = (
      await jar.writeSession({ accessToken: mcpToken, refreshToken: "unused" })
    ).split(";")[0]!;
    const wrong = await rustRequest("/api/viewer", { headers: { cookie: wrongCookie } });
    assert.deepEqual(await wrong.json(), { viewer: null });
    assert.ok(wrong.headers.getSetCookie().some((c) => c.includes("Max-Age=0")));
    checks++;
    fake.accessTokenTtlSeconds = -120;
    const expired = await fake.signIn(testable, { subject: "native-user" });
    fake.accessTokenTtlSeconds = 900;
    const before = fake.grants.length;
    const tabs = await Promise.all(
      Array.from({ length: 10 }, () =>
        rustRequest("/api/me", { headers: { cookie: expired.cookie } }),
      ),
    );
    assert.equal(fake.grants.length - before, 1, "ten tabs share one refresh");
    for (const r of tabs) {
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as { id: string }).id, "native-user");
      assert.ok(r.headers.getSetCookie().some((s) => s.startsWith("__Host-hk_session=")));
    }
    const remembered = await rustRequest("/api/me", { headers: { cookie: expired.cookie } });
    assert.equal(remembered.status, 200);
    assert.equal(fake.grants.length - before, 1);
    checks++;
    const renewed = absorbCookies(expired.cookie, remembered);
    const explicit = await rustRequest("/api/viewer", {
      headers: { cookie: renewed, authorization: "Bearer invalid" },
    });
    assert.equal(explicit.status, 401);
    assert.equal(explicit.headers.getSetCookie().length, 0);
    checks++;
    const logout = await rustRequest("/logout", {
      method: "POST",
      headers: { cookie: renewed, "content-type": "application/x-www-form-urlencoded" },
      body: "next=%2Ftags",
    });
    assert.equal(logout.headers.get("location"), "/tags");
    assert.equal(logout.headers.getSetCookie().length, 2);
    assert.equal((await rustRequest("/logout")).status, 405);
    checks++;
    const denied = await rustRequest("/api/me", {
      headers: { cookie: absorbCookies(renewed, logout) },
    });
    assert.equal(denied.status, 401);
    checks++;
    fake.accessTokenTtlSeconds = -120;
    const outageCookie = (await fake.signIn(testable, { subject: "native-user" })).cookie;
    offline = true;
    const anonymous = await rustRequest("/api/viewer", { headers: { cookie: outageCookie } });
    assert.equal(anonymous.status, 200);
    assert.deepEqual(await anonymous.json(), { viewer: null });
    assert.equal(anonymous.headers.getSetCookie().length, 0);
    assert.equal((await rustRequest("/api/me", { headers: { cookie: outageCookie } })).status, 503);
    checks++;
    assert.equal(
      (await rustRequest("/api/me", { headers: { authorization: `Bearer ${token}` } })).status,
      200,
      "cached JWKS during issuer outage",
    );
    checks++;
    offline = false;
    // Only REST article reads queue stale refreshes; MCP and other reads don't.
    await db.execute(sql`update articles set refresh_requested_at = null where id = ${ID.A}`);
    const hookClient = await connect(`${origin}/mcp/bbs`, mcpToken, fetch);
    try {
      await hookClient.callTool({ name: "get_article", arguments: { id: ID.A } });
    } finally {
      await hookClient.close();
    }
    const refreshRows = () =>
      db
        .select({ refresh_requested_at: articles.refreshRequestedAt })
        .from(articles)
        .where(eq(articles.id, ID.A));
    let rows = await refreshRows();
    assert.equal(rows[0]!.refresh_requested_at, null);
    await rustRequest(`/api/articles/${ID.A}`);
    rows = await refreshRows();
    assert.ok(rows[0]!.refresh_requested_at);
    const stamp = rows[0]!.refresh_requested_at;
    await rustRequest(`/api/articles/${ID.A}`);
    rows = await refreshRows();
    assert.deepEqual(rows[0]!.refresh_requested_at, stamp);
    checks++;
    console.log(`Rust native REST/MCP/OAuth parity: ${checks} checks passed`);
    return checks;
  } finally {
    child.kill("SIGTERM");
    if (child.exitCode === null) await once(child, "exit");
    await node.close();
    await new Promise<void>((done) => issuerServer.close(() => done()));
  }
}

/** JSON where the body is JSON, so that key order does not matter. */
function body(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function jarForTests(secret: string) {
  return createCookieJar({
    sealer: createSealer(secret, "bbs"),
    secure: true,
    now: () => new Date(),
  });
}
