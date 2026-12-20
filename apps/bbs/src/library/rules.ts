import { and, desc, eq, lt, sql } from "drizzle-orm";

import type { BbsDb } from "../db/index.ts";
import { ruleAnswers, ruleSeasons } from "../db/schema.ts";
import type { ResourceAttachment } from "./resources.ts";

const PAGE_SIZE = 30;
const MAX_TERMS = 8;

export interface RuleAnswer {
  /** Qingflow's record id. It grows over time, across seasons too. */
  id: number;
  season: number;
  /** The number the panel shows, unique within a season. */
  number: number;
  competition: string;
  manual: string;
  school: string;
  team: string;
  question: string;
  answer: string;
  questionFiles: ResourceAttachment[];
  answerFiles: ResourceAttachment[];
  updatedAt: string;
}

export interface RuleAnswers {
  seasons: { season: number; url: string; syncedAt: string }[];
  items: RuleAnswer[];
  /** Pass as `before` to read the next page. */
  next: number | null;
}

export interface RuleQuery {
  season?: number;
  q?: string;
  before?: number;
}

export async function getRuleAnswers(db: BbsDb, query: RuleQuery): Promise<RuleAnswers> {
  const haystack = sql`lower(concat_ws(' ', '#' || ${ruleAnswers.number}, ${ruleAnswers.competition}, ${ruleAnswers.school}, ${ruleAnswers.team}, ${ruleAnswers.question}, ${ruleAnswers.answer}))`;
  const terms = (query.q ?? "").split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
  const seasons = await db.select().from(ruleSeasons).orderBy(desc(ruleSeasons.season));
  const rows = await db
    .select()
    .from(ruleAnswers)
    .where(
      and(
        query.season === undefined ? undefined : eq(ruleAnswers.season, query.season),
        query.before === undefined ? undefined : lt(ruleAnswers.id, query.before),
        ...terms.map((term) => sql`strpos(${haystack}, lower(${term}::text)) > 0`),
      ),
    )
    .orderBy(desc(ruleAnswers.id))
    .limit(PAGE_SIZE + 1);
  const items = rows
    .slice(0, PAGE_SIZE)
    .map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  return {
    seasons: seasons.map((row) => ({ ...row, syncedAt: row.syncedAt.toISOString() })),
    items,
    next: rows.length > PAGE_SIZE ? items.at(-1)!.id : null,
  };
}
