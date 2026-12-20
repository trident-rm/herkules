/**
 * A season's answers as a linked, browsable book: which answers cite which, the
 * numbered questions paired with their numbered replies, and three trees over
 * the same rows. Topics are keyword matches on the question, so a question can
 * sit under several of them.
 */
import type { RuleAnswer } from "../../../src/library/rules.ts";
import { chinese } from "../lib/title.ts";
import type { TreeNode } from "../shell/Tree.tsx";

export interface Rule extends RuleAnswer {
  /** Earlier answers this one cites, and later ones that cite it. */
  readonly cites: readonly number[];
  readonly citedBy: readonly number[];
  /** Clauses of the building manual it mentions: `S22`. */
  readonly clauses: readonly string[];
  /** Everything the text filter looks at, lower-cased. */
  readonly haystack: string;
}

export interface RuleBook {
  readonly rules: readonly Rule[];
  readonly byNumber: ReadonlyMap<number, Rule>;
}

// 答疑102、157 · #285 · 编号 318 · 677号答疑 · 330条规则答疑. Never `S285` or `3月`.
const NUMBER = String.raw`(?<![\dA-Za-z.])\d{1,4}(?!\d|\s*月|\.\d)`;
const CITATION = new RegExp(
  String.raw`(?:答疑(?:问题|内容|编号|序号)?\s*第?\s*[#“"（(]*\s*|#\s*|[编序]号\s*(?=\d\d))${NUMBER}(?:\s*[、和及]\s*#?\d\d+(?!\d|\.\d))*` +
    String.raw`|${NUMBER}\s*[号条]?\s*(?:规则)?答疑`,
  "g",
);
const CLAUSE = /(?<![A-Za-z0-9])S\s?(\d{1,3})(?![\dA-Za-z])/g;

export interface TextPart {
  readonly text: string;
  /** The earlier answer this part cites. */
  readonly cites?: number;
}

/** Splits text at its citations of answers numbered below `before`. */
export function citations(
  text: string,
  before: number,
  known: { has(number: number): boolean },
): TextPart[] {
  const out: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(CITATION)) {
    for (const digits of match[0].matchAll(/\d+/g)) {
      const number = Number(digits[0]);
      if (number >= before || !known.has(number)) continue;
      const start = match.index + digits.index;
      if (start > end) out.push({ text: text.slice(end, start) });
      end = start + digits[0].length;
      out.push({ text: digits[0], cites: number });
    }
  }
  if (end < text.length) out.push({ text: text.slice(end) });
  return out;
}

const books = new WeakMap<readonly RuleAnswer[], RuleBook>();
/** Built once per response, however many components ask. */
export function ruleBook(rows: readonly RuleAnswer[]): RuleBook {
  let book = books.get(rows);
  if (!book) books.set(rows, (book = build(rows)));
  return book;
}

function build(rows: readonly RuleAnswer[]): RuleBook {
  const byNumber = new Map<number, Rule>();
  const citedBy = new Map<number, number[]>();
  // Rows come newest first and the panel may reuse a number: the newest keeps it.
  const numbers = new Set(rows.map((row) => row.number));
  const rules = rows.map((row): Rule => {
    const text = `${row.question}\n${row.answer}`;
    const cites = [
      ...new Set(citations(text, row.number, numbers).flatMap((part) => part.cites ?? [])),
    ];
    const followers = citedBy.get(row.number) ?? [];
    citedBy.set(row.number, followers);
    const rule = {
      ...row,
      cites,
      citedBy: followers,
      clauses: [...new Set([...text.matchAll(CLAUSE)].map((match) => `S${match[1]}`))],
      haystack: `#${row.number} ${text} ${row.school ?? ""} ${row.team ?? ""}`.toLowerCase(),
    };
    if (!byNumber.has(row.number)) byNumber.set(row.number, rule);
    for (const number of cites) {
      const list = citedBy.get(number) ?? [];
      if (!list.includes(row.number)) list.push(row.number);
      citedBy.set(number, list);
    }
    return rule;
  });
  for (const list of citedBy.values()) list.sort((a, b) => a - b);
  return { rules, byNumber };
}

export function words(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The question without its greeting, on one line. */
export function gist(question: string): string {
  return question
    .replace(/^\s*(尊敬的)?(组委会|官方|裁判组)?(的?老师)?(您好|你好)[，,：:。！!\s]*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface Numbered {
  readonly head: string;
  readonly items: readonly string[];
}

/** Splits `… 1. … 2. …` into its numbered items, or null if it has fewer than two. */
function numbered(text: string): Numbered | null {
  const mark = /(^|[\n：:。？?；;，,\s])[（(]?(\d{1,2})\s*[.、)）．](?!\d)\s*/g;
  let cuts: [start: number, body: number][] = [];
  for (let match = mark.exec(text); match; match = mark.exec(text)) {
    const cut: [number, number] = [match.index + match[1]!.length, mark.lastIndex];
    if (Number(match[2]) === cuts.length + 1) cuts.push(cut);
    // A second `1.` straight after the first: the earlier one was not the list.
    else if (match[2] === "1" && cuts.length === 1) cuts = [cut];
    // Step back: the separator that ends one mark can open the next.
    mark.lastIndex = Math.max(mark.lastIndex - 1, match.index + 1);
  }
  if (cuts.length < 2) return null;
  return {
    head: text.slice(0, cuts[0]![0]).trim(),
    items: cuts.map(([, body], i) => text.slice(body, cuts[i + 1]?.[0]).trim()),
  };
}

export interface Paired {
  readonly question: string;
  readonly answer: string;
  readonly pairs: readonly { question: string; answer: string }[];
}

/**
 * Lines each numbered question up with its reply. Null when the counts differ or
 * a second numbering style (一、) is mixed in, where a guess could attach a
 * ruling to the wrong question.
 */
export function pairUp({ question, answer }: Pick<RuleAnswer, "question" | "answer">) {
  if (/[一二三四]、/.test(question + answer)) return null;
  const [q, a] = [numbered(question), numbered(answer)];
  if (!q || !a || q.items.length !== a.items.length) return null;
  return {
    question: q.head,
    answer: a.head,
    pairs: q.items.map((item, i) => ({ question: item, answer: a.items[i]! })),
  } satisfies Paired;
}

export interface Thread {
  readonly rule: Rule;
  readonly children: readonly Thread[];
}

/** The chain of citations around one answer, from its earliest ancestor. Null if it stands alone. */
export function threadOf(book: RuleBook, rule: Rule): Thread | null {
  if (rule.cites.length === 0 && rule.citedBy.length === 0) return null;
  let root = rule;
  // Every citation points at a lower number, so this walk ends.
  while (root.cites.length > 0) {
    root = root.cites
      .map((number) => book.byNumber.get(number)!)
      .reduce((a, b) => (b.citedBy.length > a.citedBy.length ? b : a));
  }
  const seen = new Set<number>([root.number]);
  const grow = (from: Rule): Thread => {
    const next = from.citedBy.filter((number) => !seen.has(number));
    for (const number of next) seen.add(number);
    return { rule: from, children: next.map((number) => grow(book.byNumber.get(number)!)) };
  };
  return grow(root);
}

export const LENSES = ["主题", "条款", "手册"] as const;
export type Lens = (typeof LENSES)[number];
export type RuleNode = TreeNode<(rule: Rule) => boolean>;

const TOPICS: readonly [string, RegExp][] = [
  ["发射机构与弹丸", /发射|弹丸|枪口|摩擦轮|弹仓/],
  ["伸展与收纳尺寸", /伸展|收纳|最大尺寸/],
  ["装甲模块", /装甲/],
  ["功率、电容与电池", /电容|电池|功率|电源/],
  ["通信与图传", /通信|图传|协议|串口|链路|WiFi|蓝牙/i],
  ["云台与底盘", /云台|底盘|轮腿|麦轮|全向轮|履带/],
  ["场地与地形", /隧道|台阶|坡|高地|公路|场地|增益点/],
  ["自定义终端与控制器", /自定义终端|自定义控制器|客户端|选手端/],
  ["装配与能量单元", /装配|能量单元/],
  ["技术评审", /评审|考核|赛季规划/],
  ["激光与视觉", /激光|相机|红外|可见光/],
  ["灯条与指示灯", /灯条|指示灯|航行灯/],
  ["定位模块", /定位模块|UWB/i],
  ["成品与开源", /成品|外购|开源/],
];
const ROBOTS: readonly [string, RegExp][] = [
  ["步兵", /步兵/],
  ["英雄", /英雄/],
  ["工程", /工程机器人/],
  ["重装", /重装/],
  ["哨兵", /哨兵/],
  ["空中机器人", /空中机器人|无人机|机库/],
  ["飞镖", /飞镖/],
  ["雷达", /雷达/],
];

type Group = readonly [label: string, match: (rule: Rule) => boolean];

function branch(parent: string, rules: readonly Rule[], groups: Group[], kids?: Group[]) {
  return groups.flatMap(([label, match]): RuleNode[] => {
    const inside = rules.filter(match);
    if (inside.length === 0) return [];
    const key = `${parent}/${label}`;
    const children = kids
      ? branch(key, inside, kids).map((node) => ({
          ...node,
          value: (rule: Rule) => match(rule) && node.value(rule),
        }))
      : [];
    return [{ key, label, count: inside.length, value: match, children }];
  });
}

const distinct = (rules: readonly Rule[], of: (rule: Rule) => string): Group[] =>
  [...new Set(rules.map(of))].map((name) => [chinese(name), (rule) => of(rule) === name]);
const byCount = (nodes: RuleNode[]) => nodes.sort((a, b) => b.count! - a.count!);
const asked = ([label, pattern]: readonly [string, RegExp]): Group => [
  label,
  (rule) => pattern.test(rule.question),
];

export function ruleTree({ rules }: RuleBook, lens: Lens): RuleNode[] {
  switch (lens) {
    case "主题":
      return byCount(branch(lens, rules, TOPICS.map(asked), ROBOTS.map(asked)));
    case "条款": {
      const clauses = [...new Set(rules.flatMap((rule) => rule.clauses))];
      return byCount(
        branch(
          lens,
          rules,
          clauses.map((clause) => [clause, (rule) => rule.clauses.includes(clause)]),
        ),
      );
    }
    case "手册":
      return byCount(
        branch(
          lens,
          rules,
          distinct(rules, (rule) => rule.manual),
          distinct(rules, (rule) => rule.competition),
        ),
      );
  }
}

export function lensOf(at: string | undefined): Lens {
  return LENSES.find((lens) => at?.startsWith(`${lens}/`)) ?? "主题";
}

/** The node an `at` URL parameter names, or null if this season has no such node. */
export function nodeAt(book: RuleBook, at: string | undefined): RuleNode | null {
  if (!at) return null;
  for (const node of ruleTree(book, lensOf(at))) {
    if (node.key === at) return node;
    const child = node.children.find((c) => c.key === at);
    if (child) return child as RuleNode;
  }
  return null;
}
