/**
 * URL state, validated once. Nothing else in the SPA parses `location.search`
 * and nothing builds a query string by hand: the route schemas below are what
 * `validateSearch` runs, and `<Link search>` is typed off their outputs.
 */
/** Zod Mini, not full `zod`: the SPA only needs these few checks, and full zod is ~75 kB of the entry chunk. */
import * as z from "zod/mini";

const str = (max: number) => z.optional(z.string().check(z.maxLength(max)));
const query = z.optional(
  // The router reads `?q=2027` as a number.
  z.pipe(
    z.union([z.string(), z.number()]),
    z.pipe(z.transform(String), z.string().check(z.trim(), z.maxLength(200))),
  ),
);
const year = z.optional(z.int().check(z.positive()));

/** `/article`: the filters, all combinable. */
export const articleFilter = z.object({
  field: str(64),
  robot: str(64),
  kind: str(64),
  school: str(64),
  season: year,
});

export const articleTab = z.object({ tab: z.optional(z.literal("ai")) });

export const SCOPE = "all";
/** `/search`: a blank `q` is redirected to `/article` by the route. */
export const rankedSearch = z.object({
  q: query,
  scope: z._default(z.enum(["all", "title", "kb"]), SCOPE),
});
export type RankedSearch = z.output<typeof rankedSearch>;

export const kbSearch = z.object({ domain: str(64), robot: str(64), genre: str(64) });
export type KbSearch = z.output<typeof kbSearch>;

/** `at` is a node of the rules tree: `主题/装甲模块/步兵`. */
export const rulesSearch = z.object({ q: query, at: str(200), season: year });
export type RulesSearch = z.output<typeof rulesSearch>;

/** `/bookmarks` and `/u/{id}`: the open group. */
export const groupSearch = z.object({ group: str(36) });

export const accountSearch = z.object({ login_error: str(64) });
export type AccountSearch = z.output<typeof accountSearch>;
