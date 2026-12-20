/** The URL boundary: `location.search` is untrusted, and these are the only parsers in the SPA. */
import { describe, expect, it } from "vite-plus/test";

import { officialPath } from "../src/lib/official.ts";
import { chinese } from "../src/lib/title.ts";
import { accountSearch, articleFilter, kbSearch, rankedSearch, rulesSearch } from "../src/url.ts";

describe("search schemas", () => {
  it("reads a numeric query as text", () => {
    expect(rankedSearch.parse({ q: 2027 })).toEqual({ q: "2027", scope: "all" });
    expect(rulesSearch.parse({ q: " 伸展 ", season: 2026 })).toMatchObject({
      q: "伸展",
      season: 2026,
    });
  });

  it("accepts a missing or blank q; the /search route redirects it", () => {
    expect(rankedSearch.parse({}).q).toBeUndefined();
    expect(rankedSearch.parse({ q: "  " }).q).toBe("");
  });

  it("rejects over-long text, an unknown scope and a bad season", () => {
    expect(rankedSearch.safeParse({ q: "x".repeat(201) }).success).toBe(false);
    expect(rankedSearch.safeParse({ scope: "body" }).success).toBe(false);
    expect(articleFilter.safeParse({ season: "x" }).success).toBe(false);
    expect(kbSearch.safeParse({ domain: "x".repeat(65) }).success).toBe(false);
  });

  it("drops keys a page does not know", () => {
    expect(articleFilter.parse({ field: "机械", tag: "x" })).toEqual({ field: "机械" });
    expect(accountSearch.parse({ login_error: "invalid_state" }).login_error).toBe("invalid_state");
  });
});

describe("officialPath", () => {
  it.each([
    ["https://bbs.robomaster.com/article/2290299?source=1", "/article/2290299"],
    ["看这个 https://bbs.robomaster.com/wiki/20204847/1969149 谢谢", "/wiki/20204847/1969149"],
    ["bbs.robomaster.com/wiki/20204847", "/wiki/20204847"],
  ])("takes %s", (text, path) => {
    expect(officialPath(text)).toBe(path);
  });

  it.each(["https://bbs.robomaster.com/", "https://bbs.robomaster.com/wiki/1/2", "/article/1"])(
    "leaves %s alone",
    (text) => {
      expect(officialPath(text)).toBeNull();
    },
  );
});

describe("chinese", () => {
  it("drops the English half of an official title", () => {
    expect(chinese("RMUC 2027 比赛规则文件 Competition Rules")).toBe("RMUC 2027 比赛规则文件");
    expect(chinese("RMUL 2027 裁判系统基础测评 Referee System (Basics) Assessment")).toBe(
      "RMUL 2027 裁判系统基础测评",
    );
    expect(chinese("产品购买 & 售后 Purchase & Support")).toBe("产品购买 & 售后");
    expect(chinese("RM Assistant")).toBe("RM Assistant");
  });
});
