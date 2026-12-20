/**
 * Members' API tokens, the Node twin of `rust/src/tokens.rs`. One token reads
 * `/api/v1` and `/mcp/bbs` as its owner; it cannot manage tokens. Only its
 * SHA-256 is stored.
 */
import { createHash, randomBytes } from "node:crypto";

import type { Principal } from "@herkules/auth-middleware";
import { and, count, desc, eq } from "drizzle-orm";
import { z } from "zod";

import type { BbsDb } from "./db/index.ts";
import { apiTokens } from "./db/schema.ts";

const PREFIX = "rmw_";
const SHOWN = PREFIX.length + 6;
const SHAPE = /^rmw_[A-Za-z0-9_-]{43}$/;
export const MAX_TOKENS = 20;
/** How long a disabled member's tokens may keep working. */
const MEMBERSHIP_TTL_MS = 20_000;

export interface ApiToken {
  id: string;
  name: string;
  /** The token's first characters, to tell one from another. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface Tokens {
  list(owner: string): Promise<ApiToken[]>;
  /** The secret is not shown again. Null at the owner's limit. */
  create(owner: string, name: string): Promise<{ token: ApiToken; secret: string } | null>;
  /** False when `owner` has no such token. */
  revoke(owner: string, id: string): Promise<boolean>;
  /**
   * Null unless the request presents a live token of an enabled member; the issuer's verifier then
   * refuses it like any other bad credential. "unavailable" when the auth service did not answer.
   */
  authenticate(request: Request, resource: string): Promise<Principal | "unavailable" | null>;
}

export interface TokensDeps {
  readonly db: BbsDb;
  /** The auth service's `/auth/internal/bbs-membership`, and the secret it takes. */
  readonly membershipUrl: string;
  readonly secret: string;
  readonly fetch?: typeof fetch;
}

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const membershipAnswer = z.object({
  users: z.array(z.object({ id: z.string(), enabled: z.boolean() })),
});

const COLUMNS = {
  id: apiTokens.id,
  name: apiTokens.name,
  prefix: apiTokens.prefix,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
};
const wire = (row: Pick<typeof apiTokens.$inferSelect, keyof ApiToken>): ApiToken => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

export function createTokens({ db, membershipUrl, secret, ...deps }: TokensDeps): Tokens {
  const members = new Map<string, { enabled: boolean; at: number }>();
  const enabled = async (owner: string): Promise<boolean> => {
    const known = members.get(owner);
    if (known && Date.now() - known.at < MEMBERSHIP_TTL_MS) return known.enabled;
    const response = await (deps.fetch ?? fetch)(membershipUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ ids: [owner] }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`membership check answered ${response.status}`);
    const { users } = membershipAnswer.parse(await response.json());
    const answer = users.some((user) => user.id === owner && user.enabled);
    members.set(owner, { enabled: answer, at: Date.now() });
    return answer;
  };

  return {
    list: async (owner) =>
      (
        await db
          .select(COLUMNS)
          .from(apiTokens)
          .where(eq(apiTokens.userId, owner))
          .orderBy(desc(apiTokens.createdAt), apiTokens.id)
      ).map(wire),
    create: async (owner, name) => {
      const [held] = await db
        .select({ count: count() })
        .from(apiTokens)
        .where(eq(apiTokens.userId, owner));
      if ((held?.count ?? 0) >= MAX_TOKENS) return null;
      const value = PREFIX + randomBytes(32).toString("base64url");
      const [row] = await db
        .insert(apiTokens)
        .values({ userId: owner, name, hash: hash(value), prefix: value.slice(0, SHOWN) })
        .returning(COLUMNS);
      return { token: wire(row!), secret: value };
    },
    revoke: async (owner, id) => {
      const deleted = await db
        .delete(apiTokens)
        .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, owner)))
        .returning({ id: apiTokens.id });
      return deleted.length === 1;
    },
    authenticate: async (request, resource) => {
      const credential = /^bearer (.*)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!credential || !SHAPE.test(credential.trim())) return null;
      const [row] = await db
        .select({ ...COLUMNS, owner: apiTokens.userId })
        .from(apiTokens)
        .where(eq(apiTokens.hash, hash(credential.trim())));
      if (!row) return null;
      try {
        if (!(await enabled(row.owner))) return null;
      } catch {
        return "unavailable";
      }
      const now = new Date();
      if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
        await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id));
      }
      return {
        subject: row.owner,
        role: "member", // a token never carries its owner's admin role
        clientId: "api-token",
        resource,
        scopes: new Set(),
        issuedAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        tokenId: row.id,
        token: "", // the issuer's user-info API does not accept these
        claims: {},
      };
    },
  };
}
