/** Bookmark groups over PGlite: what a write keeps and removes, ownership, and what a profile shows. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { createUserInfo } from "@herkules/auth-middleware/userinfo";

import { createBookmarks, MAX_GROUPS, type BookmarkState } from "../src/bookmarks.ts";
import { createDb, migrate, type BbsDb } from "../src/db/index.ts";
import { bookmarkGroups, bookmarks as rows } from "../src/db/schema.ts";
import { API_RESOURCE, FAKE, createFakeApp } from "./helpers.ts";

describe("bookmarks", () => {
  let db: BbsDb;
  let t: Awaited<ReturnType<typeof createFakeApp>>;
  let cookie: string;
  let offline = false;
  const directory: typeof fetch = async (input) => {
    if (offline) return new Response("down", { status: 503 });
    const id = new URL(String(input)).pathname.split("/").at(-1)!;
    const profile = { id, displayName: `Member ${id}`, avatarUrl: "", githubId: "1" };
    return id === "nobody" ? new Response(null, { status: 404 }) : Response.json(profile);
  };

  beforeAll(async () => {
    db = await createDb("pglite://memory");
    await migrate(db);
    t = await createFakeApp({
      bookmarks: createBookmarks(db),
      userInfo: createUserInfo({ baseUrl: "http://auth.test", fetch: directory }),
    });
    ({ cookie } = await t.signIn());
  }, 60_000);
  afterAll(async () => {
    await t?.close();
    await db?.close();
  });
  beforeEach(() => db.delete(bookmarkGroups));

  const send = (method: string, path: string, body?: unknown, as: string | undefined = cookie) =>
    t.fetch(`/api/bookmarks${path}`, {
      method,
      cookie: as,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  const state = async (response: Promise<Response>) => {
    const answer = await response;
    expect(answer.status).toBe(200);
    return (await answer.json()) as BookmarkState;
  };
  const group = async (name: string) =>
    (await state(send("POST", "/groups", { name }))).groups.find((g) => g.name === name)!.id;
  const article = { kind: "article", target: FAKE.number, note: "" };

  it("a new group is private and empty, and creating it twice changes nothing", async () => {
    const id = await group(" 电控 ".trim());
    const again = await state(send("POST", "/groups", { name: " 电控 " }));
    expect(again).toEqual({ groups: [{ id, name: "电控", public: false }], items: [] });
  });

  it("saving puts the item in exactly the named groups, with one note", async () => {
    const [a, b] = [await group("a"), await group("b")];
    const first = await state(send("PUT", "", { ...article, note: " 见第二节 ", groups: [a] }));
    expect(first.items).toMatchObject([{ ...article, note: "见第二节", groups: [a] }]);
    const both = await state(send("PUT", "", { ...article, note: "改", groups: [a, b] }));
    expect(both.items).toHaveLength(1);
    expect(both.items[0]).toMatchObject({
      note: "改",
      groups: [a, b].sort(),
      createdAt: first.items[0]!.createdAt, // the first time it was saved
    });
    expect((await state(send("PUT", "", { ...article, groups: [b] }))).items[0]!.groups).toEqual([
      b,
    ]);
    expect((await state(send("PUT", "", { ...article, groups: [] }))).items).toEqual([]);
    expect(await db.select().from(rows)).toEqual([]);
  });

  it("takes articles, documents and rule answers this site has", async () => {
    const groups = [await group("a")];
    const save = (kind: string, target: string) =>
      send("PUT", "", { kind, target, note: "", groups });
    expect((await save("rule", "2027/12")).status).toBe(200);
    for (const [kind, target] of [
      ["article", "999999999"],
      ["article", "2027/12"],
      ["document", "999999999"],
      ["rule", "760"],
      ["rule", "2027/99999"],
      ["rule", "9999999999/1"],
    ] as const)
      expect((await save(kind, target)).status, `${kind} ${target}`).toBe(404);
    for (const [kind, target] of [
      ["entity", "1"],
      ["article", "01"],
      ["rule", "2027/1/2"],
      ["article", ""],
    ] as const)
      expect((await save(kind, target)).status, `${kind} ${target}`).toBe(400);
    expect((await send("PUT", "", { ...article, groups: ["x"] })).status).toBe(400);
    expect((await send("PUT", "", { ...article, groups, note: "x".repeat(501) })).status).toBe(400);
  });

  it("deleting a group drops only what no other group holds", async () => {
    const [a, b] = [await group("a"), await group("b")];
    await send("PUT", "", { ...article, groups: [a, b] });
    await send("PUT", "", { kind: "rule", target: "2027/12", note: "", groups: [a] });
    const left = await state(send("DELETE", `/groups/${a}`));
    expect(left.items).toMatchObject([{ ...article, groups: [b] }]);
    expect((await send("DELETE", `/groups/${a}`)).status).toBe(404);
    expect((await send("DELETE", "/groups/x")).status).toBe(404);
  });

  it("renames and publishes, but never to a name in use", async () => {
    const [a] = [await group("a"), await group("b")];
    const change = (body: unknown) => send("PATCH", `/groups/${a}`, body);
    expect((await state(change({ public: true }))).groups[0]).toMatchObject({
      name: "a",
      public: true,
    });
    expect((await state(change({ name: "c" }))).groups[0]).toMatchObject({
      name: "c",
      public: true,
    });
    expect((await change({ name: "b" })).status).toBe(409);
    expect((await change({ name: " " })).status).toBe(400);
    expect((await change({ public: "yes" })).status).toBe(400);
  });

  it("limits the groups of each member", async () => {
    await db
      .insert(bookmarkGroups)
      .values(Array.from({ length: MAX_GROUPS }, (_, i) => ({ userId: "u1", name: `g${i}` })));
    expect((await send("POST", "/groups", { name: "one more" })).status).toBe(409);
    expect((await send("POST", "/groups", { name: "g0" })).status).toBe(200);
  });

  it("members cannot touch each other's groups", async () => {
    const a = await group("a");
    await send("PUT", "", { ...article, groups: [a] });
    const { cookie: other } = await t.signIn("u2");
    expect(await state(send("GET", "", undefined, other))).toEqual({ groups: [], items: [] });
    expect((await send("PATCH", `/groups/${a}`, { name: "mine" }, other)).status).toBe(404);
    expect((await send("DELETE", `/groups/${a}`, undefined, other)).status).toBe(404);
    expect((await state(send("PUT", "", { ...article, groups: [a] }, other))).items).toEqual([]);
    expect((await state(send("PUT", "", { ...article, groups: [] }, other))).items).toEqual([]);
    expect((await state(send("GET", ""))).items).toHaveLength(1);
  });

  it("a profile shows other members the public groups, without notes", async () => {
    const [open, closed] = [await group("open"), await group("closed")];
    await send("PATCH", `/groups/${open}`, { public: true });
    await send("PUT", "", { ...article, note: "私人", groups: [open, closed] });
    await send("PUT", "", { kind: "rule", target: "2027/12", note: "", groups: [closed] });
    const { cookie: other } = await t.signIn("u2");
    const answer = await t.fetch("/api/profiles/u1", { cookie: other });
    expect(answer.status).toBe(200);
    const profile = (await answer.json()) as BookmarkState;
    expect(profile).toMatchObject({
      id: "u1",
      displayName: "Member u1",
      groups: [{ id: open, name: "open", public: true }],
      items: [{ kind: "article", target: FAKE.number, groups: [open] }],
    });
    expect(JSON.stringify(profile)).not.toMatch(/私人|closed|note/);
    expect((await t.fetch("/api/profiles/nobody", { cookie })).status).toBe(404);
    expect((await t.fetch("/api/profiles/..%2Fme", { cookie })).status).toBe(404);
    offline = true;
    expect((await t.fetch("/api/profiles/u1", { cookie })).status).toBe(503);
    offline = false;
  });

  it("needs a browser session", async () => {
    const headers = { authorization: `Bearer ${await t.token(API_RESOURCE)}` };
    for (const path of ["/api/bookmarks", "/api/profiles/u1"]) {
      expect((await t.fetch(path)).status).toBe(401);
      expect((await t.fetch(path, { headers, cookie })).status).toBe(401);
    }
    expect((await t.fetch("/api/v1/bookmarks", { cookie })).status).toBe(404);
  });
});
