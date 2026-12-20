/** API tokens over PGlite: limits, ownership, the membership check, and what they open in the app. */
import { readFile } from "node:fs/promises";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createDb, migrate, type BbsDb } from "../src/db/index.ts";
import { apiTokens } from "../src/db/schema.ts";
import { MAX_TOKENS, createTokens } from "../src/tokens.ts";
import { API_RESOURCE, FAKE, MCP_RESOURCE, connect, createFakeApp, fetchVia } from "./helpers.ts";

const FIELDS = new URL("./fixtures/api-v1-fields.json", import.meta.url);

/** Field names and JSON types; a list is described by its first item. */
function shape(value: unknown): unknown {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length ? [shape(value[0])] : [];
  if (typeof value !== "object") return typeof value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
}

const bearer = (secret: string) =>
  new Request("http://bbs.test/", { headers: { authorization: `Bearer ${secret}` } });

describe("api tokens", () => {
  let db: BbsDb;
  let disabled: Set<string>;
  let offline: boolean;
  const membership = vi.fn<typeof fetch>(async (_, init) => {
    if (offline) return new Response("down", { status: 503 });
    const { ids } = JSON.parse(init!.body as string) as { ids: string[] };
    return Response.json({ users: ids.map((id) => ({ id, enabled: !disabled.has(id) })) });
  });
  /** A fresh store each time, because the membership answer is cached. */
  const store = () =>
    createTokens({
      db,
      membershipUrl: "http://auth.test/auth/internal/bbs-membership",
      secret: "shared-secret",
      fetch: membership,
    });

  beforeAll(async () => {
    db = await createDb("pglite://memory");
    await migrate(db);
  }, 60_000);
  afterAll(() => db?.close());
  beforeEach(async () => {
    await db.delete(apiTokens);
    membership.mockClear();
    disabled = new Set();
    offline = false;
  });

  it("identifies its owner as a member, and stores no secret", async () => {
    const tokens = store();
    const { token, secret } = (await tokens.create("u1", "laptop"))!;
    expect(secret).toMatch(/^rmw_[A-Za-z0-9_-]{43}$/);
    expect(secret.startsWith(token.prefix)).toBe(true);
    expect(JSON.stringify(await db.select().from(apiTokens))).not.toContain(secret);
    expect(await tokens.authenticate(bearer(secret), API_RESOURCE)).toMatchObject({
      subject: "u1",
      role: "member",
      resource: API_RESOURCE,
    });
    expect((await tokens.list("u1"))[0]!.lastUsedAt).not.toBeNull();
    const [url, init] = membership.mock.calls[0]!;
    expect(url).toBe("http://auth.test/auth/internal/bbs-membership");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer shared-secret");
  });

  it("leaves every other credential to the issuer's verifier", async () => {
    const tokens = store();
    for (const credential of ["rmw_short", `rmw_${"x".repeat(43)}`, "a.b.c"]) {
      expect(await tokens.authenticate(bearer(credential), API_RESOURCE)).toBeNull();
    }
    expect(await tokens.authenticate(new Request("http://bbs.test/"), API_RESOURCE)).toBeNull();
    expect(membership).not.toHaveBeenCalled();
  });

  it("refuses a disabled member, and decides nothing while the auth service is down", async () => {
    const { secret } = (await store().create("u1", "laptop"))!;
    disabled.add("u1");
    expect(await store().authenticate(bearer(secret), API_RESOURCE)).toBeNull();
    offline = true;
    expect(await store().authenticate(bearer(secret), API_RESOURCE)).toBe("unavailable");
  });

  it("only the owner can revoke", async () => {
    const tokens = store();
    const { token, secret } = (await tokens.create("u1", "laptop"))!;
    expect(await tokens.list("u2")).toEqual([]);
    expect(await tokens.revoke("u2", token.id)).toBe(false);
    expect(await tokens.revoke("u1", token.id)).toBe(true);
    expect(await tokens.authenticate(bearer(secret), API_RESOURCE)).toBeNull();
  });

  it("limits each member separately", async () => {
    const tokens = store();
    for (let i = 0; i < MAX_TOKENS; i++) expect(await tokens.create("u1", `t${i}`)).not.toBeNull();
    expect(await tokens.create("u1", "one more")).toBeNull();
    expect(await tokens.create("u2", "first")).not.toBeNull();
  });

  describe("in the app", () => {
    let t: Awaited<ReturnType<typeof createFakeApp>>;
    beforeAll(async () => {
      t = await createFakeApp({ tokens: store() });
    });
    afterAll(() => t?.close());
    const create = (cookie: string | undefined, body: string, headers = {}) =>
      t.fetch("/api/tokens", {
        method: "POST",
        cookie,
        headers: { "content-type": "application/json", ...headers },
        body,
      });
    const secretOf = async (cookie: string) =>
      ((await (await create(cookie, '{"name":"laptop"}')).json()) as { secret: string }).secret;

    it("a browser session creates, lists and revokes tokens", async () => {
      const { cookie } = await t.signIn();
      const made = await create(cookie, '{"name":"  laptop "}');
      expect(made.status).toBe(201);
      const { token } = (await made.json()) as { token: { id: string } };
      expect(token).toMatchObject({ name: "laptop", lastUsedAt: null });
      expect(await (await t.fetch("/api/tokens", { cookie })).json()).toEqual({ items: [token] });
      const revoke = () => t.fetch(`/api/tokens/${token.id}`, { method: "DELETE", cookie });
      expect((await revoke()).status).toBe(204);
      expect((await revoke()).status).toBe(404);
      expect((await t.fetch("/api/tokens/x", { method: "DELETE", cookie })).status).toBe(404);
    });

    it("rejects bad names", async () => {
      const { cookie } = await t.signIn();
      const bad = ['{"name":" "}', `{"name":"${"x".repeat(81)}"}`, '{"name":"a\\nb"}', "{}", "{"];
      for (const body of bad) expect((await create(cookie, body)).status, body).toBe(400);
    });

    it("nothing but a browser session manages tokens", async () => {
      const { cookie } = await t.signIn();
      const secret = await secretOf(cookie);
      expect((await create(undefined, '{"name":"x"}')).status).toBe(401);
      for (const credential of [secret, await t.token(API_RESOURCE)]) {
        const headers = { authorization: `Bearer ${credential}` };
        expect((await t.fetch("/api/tokens", { headers, cookie })).status).toBe(401);
        expect((await create(cookie, '{"name":"x"}', headers)).status).toBe(401);
      }
    });

    it("/api/v1 answers members only, by token, bearer or cookie", async () => {
      const { cookie } = await t.signIn();
      const secret = await secretOf(cookie);
      const path = `/api/v1/articles/${FAKE.number}`;
      const site = await (await t.fetch(`/api/articles/${FAKE.number}`)).json();
      const anonymous = await t.fetch(path);
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("www-authenticate")).toContain("Bearer");
      for (const init of [
        { headers: { authorization: `Bearer ${secret}` } },
        { headers: { authorization: `Bearer ${await t.token(API_RESOURCE)}` } },
        { cookie },
      ]) {
        const res = await t.fetch(path, init);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(await res.json()).toEqual(site);
      }
      const wrong = { headers: { authorization: `Bearer rmw_${"x".repeat(43)}` } };
      expect((await t.fetch(path, wrong)).status).toBe(401);
    });

    it("/api/v1 serves the documented routes and no others", async () => {
      const { cookie } = await t.signIn();
      const headers = { authorization: `Bearer ${await secretOf(cookie)}` };
      const get = (path: string) => t.fetch(`/api/v1${path}`, { headers });
      for (const path of [
        "/articles?limit=1",
        `/articles/${FAKE.id}/content?format=markdown`,
        `/articles/${FAKE.id}/ai`,
        "/search?q=PID",
        "/tags",
        "/kb/browse",
        "/kb/entities",
        `/kb/entities/${FAKE.entityName}`,
        "/resources",
        "/rules",
        "/rules/2027",
        "/status",
      ]) {
        expect((await get(path)).status, path).toBe(200);
      }
      expect((await get("/search?q=")).status).toBe(400);
      for (const path of ["/tokens", "/me", "/viewer", "/article-index"]) {
        const res = await get(path);
        expect(res.status, path).toBe(404);
        expect(await res.json()).toMatchObject({ error: "not_found" });
      }
    });

    it("/api/v1 keeps its fields", async () => {
      const { cookie } = await t.signIn();
      const shapes: Record<string, unknown> = {};
      for (const path of [
        "/articles",
        `/articles/${FAKE.id}`,
        `/articles/${FAKE.id}/ai`,
        "/search?q=PID",
        "/tags",
        "/kb/browse",
        "/kb/entities",
        `/kb/entities/${FAKE.entityName}`,
        "/resources",
        "/resources/2",
        "/rules",
        "/rules/2027",
        "/rules/2027/12",
        "/status",
      ]) {
        const res = await t.fetch(`/api/v1${path}`, { cookie });
        expect(res.status, path).toBe(200);
        shapes[path] = shape(await res.json());
      }
      // Adding a field to the file is fine. Removing or retyping one breaks readers: see API.md.
      expect(shapes).toEqual(JSON.parse(await readFile(FIELDS, "utf8")));
    });

    it("a token opens the MCP server as its owner, and an outage is a 503", async () => {
      const { cookie } = await t.signIn("u7");
      const secret = await secretOf(cookie);
      const client = await connect(MCP_RESOURCE, secret, fetchVia(t.app));
      try {
        const status = await client.callTool({ name: "library_status", arguments: {} });
        expect(status.structuredContent).toMatchObject({ caller: { id: "u7", role: "member" } });
      } finally {
        await client.close();
      }
      const other = await t.signIn("u8");
      const unseen = await secretOf(other.cookie);
      offline = true;
      const res = await t.fetch("/api/v1/tags", { headers: { authorization: `Bearer ${unseen}` } });
      expect(res.status).toBe(503);
      expect(res.headers.get("www-authenticate")).toBeNull();
    });
  });
});
