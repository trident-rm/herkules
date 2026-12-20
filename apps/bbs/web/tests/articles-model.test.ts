import { describe, expect, it } from "vite-plus/test";

import type { ArticleIndexEntry } from "../../src/library/types.ts";
import { articleTree, matches, options, toArticle } from "../src/articles/model.ts";
import { suggest, termsOf } from "../src/shell/omni.ts";

const entry = (over: Partial<ArticleIndexEntry>): ArticleIndexEntry => ({
  id: "1",
  title: "自瞄开源",
  season: null,
  team: null,
  author: null,
  at: "2026-12-18T08:42:25.000Z",
  tags: [],
  summary: null,
  cover: null,
  ...over,
});
const articles = [
  entry({ season: "RM2026", team: "华南理工大学 华南虎", tags: ["机械/步兵", "算法/哨兵"] }),
  entry({ season: "RMUC2026", team: "华南理工大学（广州国际校区）-虎", tags: ["机械/技术资料"] }),
  entry({ season: "RM2025", team: "东林Ares", tags: ["AI/AI", "机械/步兵"] }),
  entry({ season: "RM2027", title: "赛季 赞助通知", tags: ["官方信息/公告"] }),
].map(toArticle);

describe("toArticle", () => {
  it("splits the school from the team name", () => {
    expect(articles.map((a) => [a.school, a.squad])).toEqual([
      ["华南理工大学", "华南虎"],
      ["华南理工大学（广州国际校区）", "虎"],
      [null, "东林Ares"],
      [null, null],
    ]);
  });

  it("types each tag and the season, and repairs a title cut at 赛季", () => {
    expect(articles[0]!.topics).toEqual([
      { field: "机械", robot: "步兵" },
      { field: "算法", robot: "哨兵" },
    ]);
    expect(articles[2]!.topics[0]).toEqual({ field: "AI" });
    expect(articles[1]!.year).toBe(2026);
    expect(articles[3]).toMatchObject({ title: "RM2027 赛季 赞助通知", official: true });
  });
});

describe("filters", () => {
  it("reads 方向 and 兵种 together as one tag", () => {
    const ids = (filter: Parameters<typeof matches>[1]) =>
      articles.flatMap((a, i) => (matches(a, filter) ? i : []));
    expect(ids({ field: "机械", robot: "步兵" })).toEqual([0, 2]);
    expect(ids({ field: "机械", robot: "哨兵" })).toEqual([]);
    expect(ids({ field: "机械", season: 2026 })).toEqual([0, 1]);
  });

  it("counts each option under the other filters only", () => {
    expect(options(articles, { field: "机械", robot: "步兵" }, "robot")).toEqual([
      { value: "步兵", count: 2 },
    ]);
    expect(options(articles, { season: 2026 }, "season").map((o) => o.value)).toEqual([
      2027, 2026, 2025,
    ]);
  });

  it("builds trees whose nodes are filters", () => {
    const robot = articleTree(articles, "兵种")[0]!;
    expect(robot).toMatchObject({ label: "步兵", count: 2, value: { robot: "步兵" } });
    expect(robot.children).toMatchObject([
      { label: "机械", count: 2, value: { robot: "步兵", field: "机械" } },
    ]);
  });
});

describe("suggest", () => {
  const terms = termsOf(articles);
  it("matches any facet, or the one a prefix names", () => {
    expect(suggest(terms, "华南").map((t) => t.facet)).toEqual(["school", "school"]);
    expect(suggest(terms, "学校：广州")).toHaveLength(1);
    expect(suggest(terms, "兵种:").map((t) => t.value)).toEqual(["步兵", "哨兵"]);
    expect(suggest(terms, "方向:华南")).toEqual([]);
    expect(suggest(terms, " ")).toEqual([]);
  });
});
