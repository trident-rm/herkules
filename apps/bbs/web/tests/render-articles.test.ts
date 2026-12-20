/**
 * Smoke renders of the router-free halves of the feed and search rows. No DOM
 * library: `renderToString` catches a crashing component and pins the meta
 * line's rules. `.ts` with `createElement` because the vitest include pattern
 * is `web/tests/**\/*.test.ts` — a `.tsx` file would not be collected.
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import type { ArticleSummaryDTO } from "../../src/api/dto.ts";
import { ArticleRowBody, fromSummary } from "../src/articles/ArticleRow.tsx";
import { Snippet } from "../src/search/Snippet.tsx";
import type { Segment } from "../src/search/snippet.ts";
import { trimSegments } from "../src/search/snippet.ts";

const hit: ArticleSummaryDTO = {
  id: "a1",
  sourceArticleId: "123",
  url: "https://bbs.robomaster.com/article/123",
  title: "[2024赛季][东林Ares]自瞄开源",
  titleParts: { season: "2024赛季", team: "东林Ares", labels: ["开源"], topic: "自瞄" },
  author: "阿雷斯",
  publishedAt: "2024-03-02T10:00:00.000Z",
  discoveredAt: "2024-03-03T10:00:00.000Z",
  fetchedAt: "2024-03-03T10:00:00.000Z",
  isPinned: true,
  tags: ["算法/步兵", "算法/哨兵"],
  introduction: null,
  excerpt: "简介：一个自瞄方案",
  bodyChars: 820,
  linkCount: 2,
  imageCount: 1,
  cover: "01IMG",
  tldr: null,
};
const article = fromSummary(hit);

describe("ArticleRowBody", () => {
  const html = renderToString(createElement(ArticleRowBody, { article }));

  it("renders the topic, the team, the typed tags and the Shanghai date", () => {
    for (const text of ["自瞄", "东林Ares", "2024", "算法", "步兵", "哨兵", "2024-03-02"]) {
      expect(html).toContain(text);
    }
    expect(html.match(/算法/g)).toHaveLength(1); // one chip per 方向, however many tags share it
  });

  it("shows the first image as a cover", () => {
    expect(html).toContain('src="/api/images/01IMG/480.webp"');
  });

  it("strips the corpus's 简介 label from the excerpt", () => {
    expect(html).toContain("一个自瞄方案");
    expect(html).not.toContain("简介：");
  });

  it("prefers the AI one-liner over the crawled excerpt", () => {
    const withTldr = renderToString(
      createElement(ArticleRowBody, { article: fromSummary({ ...hit, tldr: "一句话总结" }) }),
    );
    expect(withTldr).toContain("一句话总结");
    expect(withTldr).not.toContain("一个自瞄方案");
  });
});

describe("Snippet", () => {
  const segments: readonly Segment[] = [
    { text: "关于", hit: false },
    { text: "自瞄", hit: true },
    { text: "的", hit: false },
    { text: "底盘", hit: true },
  ];

  it("marks every hit segment and nothing else", () => {
    const html = renderToString(createElement(Snippet, { segments }));
    expect(html.match(/<mark>/g)).toHaveLength(2);
    expect(html).toContain("<mark>自瞄</mark>");
    expect(html).toContain("<mark>底盘</mark>");
  });

  it("keeps every hit after trimming", () => {
    const long: readonly Segment[] = [
      { text: "前".repeat(400), hit: false },
      { text: "自瞄", hit: true },
      { text: "后".repeat(400), hit: false },
    ];
    const html = renderToString(createElement(Snippet, { segments: trimSegments(long) }));
    expect(html.match(/<mark>/g)).toHaveLength(1);
    expect(html).toContain("<mark>自瞄</mark>");
    expect(html).toContain("…");
  });
});
