/** Joining bookmarks to what they point to, and the browser's writes against the real app. */
import { QueryClient } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { BookmarkState } from "../../src/bookmarks.ts";
import type { RuleAnswer } from "../../src/library/rules.ts";
import type { TestBbs } from "../../tests/helpers.ts";
import { APP_ORIGIN, createTestBbs, fetchVia } from "../../tests/helpers.ts";
import { createApi, type BbsApi } from "../src/api/client.ts";
import { createQueries } from "../src/api/queries.ts";
import { resolve, titleSources, withBookmark, type Sources } from "../src/bookmarks/model.ts";

const at = "2026-12-01T00:00:00.000Z";
const article = { kind: "article", target: "7", note: "", groups: ["a"] } as const;
const state: BookmarkState = {
  groups: [{ id: "a", name: "a", public: false }],
  items: [
    { kind: "rule", target: "2027/3", note: "n", groups: ["a"], createdAt: at },
    { kind: "article", target: "7", note: "", groups: ["a"], createdAt: at },
  ],
};

describe("withBookmark", () => {
  it("adds first, changes in place, and removes with the last group", () => {
    const added = withBookmark(state, { ...article, target: "8", groups: ["a"] });
    expect(added.items.map((item) => item.target)).toEqual(["8", "2027/3", "7"]);
    const changed = withBookmark(state, { ...article, note: "x", groups: ["a", "b"] });
    expect(changed.items[1]).toEqual({ ...article, note: "x", groups: ["a", "b"], createdAt: at });
    expect(changed.items).toHaveLength(2);
    expect(withBookmark(state, { ...article, groups: [] }).items).toEqual([state.items[0]]);
  });
});

describe("resolve", () => {
  const rule = { id: 1, season: 2027, number: 3, question: "您好，可以吗？", answer: "可以" };
  const sources: Sources = {
    index: [
      {
        id: "7",
        title: "自瞄",
        season: null,
        team: null,
        author: null,
        at,
        tags: [],
        summary: null,
        cover: null,
      },
    ],
    catalog: {
      tree: [{ id: "1", title: "手册", children: [{ id: "2", title: "V1.0", children: [] }] }],
      syncedAt: at,
      updatedAt: { "2": at },
    },
    rules: new Map([[2027, [{ ...rule, updatedAt: at } as RuleAnswer]]]),
  };

  it("finds each kind, and says when one is gone", () => {
    expect(resolve(article, sources)).toMatchObject({ kind: "article", title: "自瞄" });
    expect(resolve({ kind: "document", target: "2" }, sources)).toMatchObject({
      title: "V1.0",
      at,
    });
    expect(resolve({ kind: "rule", target: "2027/3" }, sources)).toMatchObject({
      title: "可以吗？",
    });
    for (const gone of [
      { kind: "article", target: "8" },
      { kind: "document", target: "3" },
      { kind: "rule", target: "2026/3" },
    ] as const)
      expect(resolve(gone, sources)).toEqual({ kind: "gone" });
  });

  it("loads only the title sources still in the list", () => {
    const doc = { kind: "document", target: "2" } as const;
    expect(titleSources([])).toEqual({ articles: false, documents: false, seasons: [] });
    expect(titleSources([doc])).toEqual({ articles: false, documents: true, seasons: [] });
    expect(titleSources([article])).toEqual({ articles: true, documents: false, seasons: [] });
    expect(titleSources([...state.items, doc, { kind: "rule", target: "2027/9" }])).toEqual({
      articles: true,
      documents: true,
      seasons: [2027],
    });
    const remaining = withBookmark(state, { ...article, groups: [] });
    expect(titleSources(remaining.items)).toEqual({
      articles: false,
      documents: false,
      seasons: [2027],
    });
  });
});

describe("the bookmark client against the real app", () => {
  let bbs: TestBbs;
  let api: BbsApi;
  let subject: string;
  let target: string;
  beforeAll(async () => {
    bbs = await createTestBbs({ importFixture: true });
    const signed = await bbs.signIn();
    subject = signed.subject;
    const send = fetchVia(bbs.app);
    api = createApi({
      origin: APP_ORIGIN,
      fetch: (input, init) => {
        const request = new Request(input, init);
        request.headers.set("cookie", signed.cookie);
        return send(request);
      },
    });
    target = (await api.articleIndex())[0]!.id;
  }, 60_000);
  afterAll(() => bbs?.close());

  it("saves to a new group, publishes it and deletes it", async () => {
    const id = (await api.createGroup("电控")).groups[0]!.id;
    const saved = await api.saveBookmark({ kind: "article", target, note: "看", groups: [id] });
    expect(saved.items).toMatchObject([{ target, note: "看", groups: [id] }]);
    expect((await api.updateGroup(id, { public: true, name: "嵌入式" })).groups).toEqual([
      { id, name: "嵌入式", public: true },
    ]);
    expect(await api.bookmarks()).toEqual(
      await new QueryClient().fetchQuery(createQueries(api).bookmarks()),
    );
    expect(subject).toBeTruthy();
    expect(await api.deleteGroup(id)).toEqual({ groups: [], items: [] });
  });
});
