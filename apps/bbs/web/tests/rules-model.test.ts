import { describe, expect, it } from "vite-plus/test";

import type { RuleAnswer } from "../../src/library/rules.ts";
import { citations, gist, nodeAt, pairUp, ruleBook, threadOf } from "../src/rules/model.ts";

const rule = (number: number, question: string, answer = "允许。"): RuleAnswer => ({
  id: number,
  season: 2027,
  number,
  competition: "超级对抗赛 University Championship",
  manual: "规则手册 Rules Manual",
  school: "复旦大学",
  team: "星云EGA",
  question,
  answer,
  updatedAt: "2026-12-17T09:34:20.000Z",
});
const every = { has: () => true };
const cited = (text: string, before = 1000) =>
  citations(text, before, every).flatMap((part) => part.cites ?? []);

describe("citations", () => {
  it.each([
    ["可参考规则答疑编号102、157、285", [102, 157, 285]],
    ["根据规则答疑681号，其提到", [681]],
    ["根据 #303、#411 答疑", [303, 411]],
    ["677号答疑确定了", [677]],
    ["568 号答疑里提到", [568]],
    ["330条规则答疑中提到", [330]],
    ["答疑 编号100，只说明", [100]],
    ["可参考编号102、157规则答疑", [102, 157]],
    ["（参考答疑102、300、303）", [102, 300, 303]],
  ])("reads %s", (text, numbers) => {
    expect(cited(text)).toEqual(numbers);
  });

  it.each(["对于S568答疑", "答疑S285", "3.答疑允许", "答疑3月更新", "制作规范27/28", "第4点"])(
    "ignores %s",
    (text) => {
      expect(cited(text)).toEqual([]);
    },
  );

  it("links only earlier answers and keeps the text whole", () => {
    expect(cited("答疑12、34", 34)).toEqual([12]);
    const text = "见 #12 与 #34。";
    expect(
      citations(text, 99, every)
        .map((part) => part.text)
        .join(""),
    ).toBe(text);
  });
});

describe("pairUp", () => {
  it("lines numbered questions up with their replies", () => {
    expect(
      pairUp({ question: "您好：\n1. 可以A吗？\n2. 尺寸1.5米？", answer: "1、可以 2、不可以" }),
    ).toEqual({
      question: "您好：",
      answer: "",
      pairs: [
        { question: "可以A吗？", answer: "可以" },
        { question: "尺寸1.5米？", answer: "不可以" },
      ],
    });
  });

  it("gives up when a reply could land on the wrong question", () => {
    expect(pairUp({ question: "1. A 2. B 3. C", answer: "1. 是 2. 否" })).toBeNull();
    expect(pairUp({ question: "一、1. A 2. B", answer: "1. 是 2. 否" })).toBeNull();
    expect(pairUp({ question: "A？", answer: "是" })).toBeNull();
  });
});

describe("ruleBook", () => {
  const book = ruleBook([
    rule(4, "步兵装甲 答疑3 与 S22"),
    rule(3, "答疑1 追问"),
    rule(2, "答疑1 追问"),
    rule(1, "组委会您好：\n装甲能否倾斜？"),
  ]);

  it("threads answers through their citations", () => {
    expect(book.byNumber.get(1)!.citedBy).toEqual([2, 3]);
    const thread = threadOf(book, book.byNumber.get(4)!)!;
    expect(thread.rule.number).toBe(1);
    expect(thread.children.map((c) => [c.rule.number, c.children.length])).toEqual([
      [2, 0],
      [3, 1],
    ]);
  });

  it("finds tree nodes by their URL key", () => {
    const at = (key: string) =>
      book.rules.filter(nodeAt(book, key)!.value).map((row) => row.number);
    expect(at("主题/装甲模块")).toEqual([4, 1]);
    expect(at("主题/装甲模块/步兵")).toEqual([4]);
    expect(at("条款/S22")).toEqual([4]);
    expect(at("手册/规则手册/超级对抗赛")).toHaveLength(4);
    expect(nodeAt(book, "条款/S999")).toBeNull();
  });

  it("drops the greeting from a question", () => {
    expect(gist("组委会您好：\n装甲能否倾斜？")).toBe("装甲能否倾斜？");
  });
});
