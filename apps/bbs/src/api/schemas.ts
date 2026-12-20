/**
 * Request validation. Every query string entering the app is parsed here into
 * the library's own argument shape; nothing downstream re-checks a bound and
 * nothing downstream sees a raw string (validate at the edge, trust inside).
 */
import { z } from "zod";

import { MAX_GROUPS } from "../bookmarks.ts";
import { DEFAULT_LIMIT, MAX_LIMIT } from "../library/cursor.ts";

/** rm-wenku treated `limit=0` as "default"; the SPA still sends it on first load. */
const limit = (max = MAX_LIMIT, fallback: number = DEFAULT_LIMIT) =>
  z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .transform((n) => (!n ? fallback : Math.min(n, max)));

export const scope = z.enum(["all", "title", "kb"]).default("all");

export const articleListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  scope,
  tag: z.string().max(120).optional(),
  group: z.string().max(120).optional(),
  cursor: z.string().max(512).optional(),
  limit: limit(),
});

/** 400 on blank, as rm-wenku did — an empty ranked search has no meaning. */
export const searchQuery = articleListQuery.extend({ q: z.string().trim().min(1).max(200) });

export const kbBrowseQuery = z.object({
  q: z.string().trim().max(200).optional(),
  domain: z.string().max(64).optional(),
  robot: z.string().max(64).optional(),
  genre: z.string().max(64).optional(),
  limit: limit(1000, 200),
});

export const entityListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  limit: limit(500, 200),
});

const positiveInt = z.coerce.number().int().min(1).max(2_147_483_647);
export const ruleSeasonParam = z.object({ season: positiveInt });
export const ruleAnswerParam = z.object({ season: positiveInt, number: positiveInt });

export const contentQuery = z.object({
  format: z.enum(["text", "markdown", "html"]).default("text"),
});

/** An archive ULID, or the forum's own post number. */
export const articleIdParam = z.string().regex(/^(?:[0-9A-HJKMNP-TV-Z]{26}|[1-9]\d{0,18})$/i);

const printable = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^\P{Cc}*$/u);
/** A name a member typed. */
const label = printable(80).min(1);

/** A new API token or bookmark group. */
export const newNameBody = z.object({ name: label });
/** An API token or a bookmark group. */
export const uuidParam = z.object({ id: z.uuid() });

export const bookmarkBody = z.object({
  kind: z.enum(["article", "document", "rule"]),
  /** A forum post number, a document id or `{season}/{number}`. */
  target: z.string().regex(/^[1-9]\d{0,18}(?:\/[1-9]\d{0,18})?$/),
  note: printable(500),
  groups: z.array(z.uuid()).max(MAX_GROUPS),
});
export const bookmarkGroupBody = z.object({ name: label.nullish(), public: z.boolean().nullish() });
/** The issuer's `sub`. */
export const memberParam = z.object({ id: z.string().regex(/^[\w-]{1,64}$/) });

/** Our two stored sizes of an article image. */
export const imageParam = z.object({
  id: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/i),
  file: z.enum(["480.webp", "1600.webp"]),
});

/** `/kb/entities/:name` accepts a display name or a key; `entityKey()` normalises either. */
export const entityNameParam = z.string().min(1).max(200);
