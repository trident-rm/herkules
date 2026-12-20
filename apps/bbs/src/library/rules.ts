import { and, count, desc, eq, sql } from "drizzle-orm";

import type { BbsDb } from "../db/index.ts";
import { ruleAnswers, ruleSeasons } from "../db/schema.ts";
import { parseTerms } from "../db/search/terms.ts";
import type { ResourceAttachment } from "./resources.ts";

const LATEST = 5;

export interface RuleAnswer {
  /** Qingflow's record id. It grows over time, across seasons too. */
  id: number;
  season: number;
  /** The number the panel shows. */
  number: number;
  competition: string;
  manual: string;
  school: string;
  team: string;
  question: string;
  answer: string;
  updatedAt: string;
}

/** An answer with its attachments, whose links are long and expire daily. */
export interface RuleDetail extends RuleAnswer {
  questionFiles: ResourceAttachment[];
  answerFiles: ResourceAttachment[];
}

export interface RuleOverview {
  seasons: { season: number; url: string; syncedAt: string; count: number }[];
  latest: RuleAnswer[];
}

const COLUMNS = {
  id: ruleAnswers.id,
  season: ruleAnswers.season,
  number: ruleAnswers.number,
  competition: ruleAnswers.competition,
  manual: ruleAnswers.manual,
  school: ruleAnswers.school,
  team: ruleAnswers.team,
  question: ruleAnswers.question,
  answer: ruleAnswers.answer,
  updatedAt: ruleAnswers.updatedAt,
};

const wire = <T extends { updatedAt: Date }>(row: T) => ({
  ...row,
  updatedAt: row.updatedAt.toISOString(),
});

export async function getRuleOverview(db: BbsDb): Promise<RuleOverview> {
  const seasons = await db
    .select({
      season: ruleSeasons.season,
      url: ruleSeasons.url,
      syncedAt: ruleSeasons.syncedAt,
      count: count(ruleAnswers.id),
    })
    .from(ruleSeasons)
    .leftJoin(ruleAnswers, eq(ruleAnswers.season, ruleSeasons.season))
    .groupBy(ruleSeasons.season)
    .orderBy(desc(ruleSeasons.season));
  const latest = await db
    .select(COLUMNS)
    .from(ruleAnswers)
    .orderBy(desc(ruleAnswers.id))
    .limit(LATEST);
  return {
    seasons: seasons.map((row) => ({ ...row, syncedAt: row.syncedAt.toISOString() })),
    latest: latest.map(wire),
  };
}

/** A whole season, newest first: the browser does its own filtering. */
export async function getRuleSeason(db: BbsDb, season: number): Promise<RuleAnswer[]> {
  const rows = await db
    .select(COLUMNS)
    .from(ruleAnswers)
    .where(eq(ruleAnswers.season, season))
    .orderBy(desc(ruleAnswers.id));
  return rows.map(wire);
}

/** Answers containing every term, newest first. */
export async function searchRules(
  db: BbsDb,
  query: { q: string; season?: number; limit: number },
): Promise<RuleAnswer[]> {
  const text = sql`lower(normalize(concat_ws(' ', ${ruleAnswers.question}, ${ruleAnswers.answer}, ${ruleAnswers.school}, ${ruleAnswers.team}), NFKC))`;
  const rows = await db
    .select(COLUMNS)
    .from(ruleAnswers)
    .where(
      and(
        query.season === undefined ? undefined : eq(ruleAnswers.season, query.season),
        ...parseTerms(query.q).map((term) => sql`${text} LIKE ${`%${term.pattern}%`}`),
      ),
    )
    .orderBy(desc(ruleAnswers.id))
    .limit(query.limit);
  return rows.map(wire);
}

export async function getRuleAnswer(
  db: BbsDb,
  season: number,
  number: number,
): Promise<RuleDetail | null> {
  // The panel does not promise unique numbers; the newest record wins.
  const [row] = await db
    .select()
    .from(ruleAnswers)
    .where(and(eq(ruleAnswers.season, season), eq(ruleAnswers.number, number)))
    .orderBy(desc(ruleAnswers.id))
    .limit(1);
  return row ? wire(row) : null;
}
