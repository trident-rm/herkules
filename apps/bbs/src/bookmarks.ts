/**
 * Members' bookmark groups, the Node twin of `rust/src/bookmarks.rs`. A bookmark exists while a
 * group holds it. Notes are the owner's own and never part of a profile.
 */
import { and, asc, count, desc, eq, inArray, min, ne, notInArray, sql } from "drizzle-orm";

import type { BbsDb } from "./db/index.ts";
import { bookmarkGroups, bookmarks } from "./db/schema.ts";

export const MAX_GROUPS = 50;

export type BookmarkKind = (typeof bookmarks.$inferSelect)["kind"];

export interface BookmarkGroup {
  id: string;
  name: string;
  public: boolean;
}

/** What the profile page shows of a bookmark. */
export interface PublicBookmark {
  kind: BookmarkKind;
  /** A forum post number, a document id or `{season}/{number}`. */
  target: string;
  groups: string[];
  createdAt: string;
}

export interface Bookmark extends PublicBookmark {
  note: string;
}

export interface BookmarkState {
  /** Oldest first. */
  groups: BookmarkGroup[];
  /** Newest first. */
  items: Bookmark[];
}

export interface Bookmarks {
  list(owner: string): Promise<BookmarkState>;
  /** The public groups and what they hold. */
  published(owner: string): Promise<{ groups: BookmarkGroup[]; items: PublicBookmark[] }>;
  /** Puts the item in exactly these of the owner's groups; none of them removes it. */
  save(
    owner: string,
    item: Pick<Bookmark, "kind" | "target" | "note"> & { groups: readonly string[] },
  ): Promise<void>;
  /** Does nothing when the owner has a group of that name. False at the owner's limit. */
  createGroup(owner: string, name: string): Promise<boolean>;
  updateGroup(
    owner: string,
    id: string,
    change: { name?: string | null | undefined; public?: boolean | null | undefined },
  ): Promise<"updated" | "missing" | "taken">;
  /** Also removes the bookmarks no other group holds. False when `owner` has no such group. */
  deleteGroup(owner: string, id: string): Promise<boolean>;
}

export function createBookmarks(db: BbsDb): Bookmarks {
  const read = async (owner: string, onlyPublic: boolean): Promise<BookmarkState> => {
    const mine = and(
      eq(bookmarkGroups.userId, owner),
      onlyPublic ? eq(bookmarkGroups.public, true) : undefined,
    );
    const groups = await db
      .select({
        id: bookmarkGroups.id,
        name: bookmarkGroups.name,
        public: bookmarkGroups.public,
      })
      .from(bookmarkGroups)
      .where(mine)
      .orderBy(asc(bookmarkGroups.createdAt), asc(bookmarkGroups.id));
    const rows = await db
      .select({
        kind: bookmarks.kind,
        target: bookmarks.target,
        note: sql<string>`max(${bookmarks.note})`,
        groups: sql<string[]>`json_agg(${bookmarks.groupId} order by ${bookmarks.groupId})`,
        createdAt: min(bookmarks.createdAt),
      })
      .from(bookmarks)
      .innerJoin(bookmarkGroups, eq(bookmarkGroups.id, bookmarks.groupId))
      .where(mine)
      .groupBy(bookmarks.kind, bookmarks.target)
      .orderBy(desc(min(bookmarks.createdAt)), asc(bookmarks.kind), asc(bookmarks.target));
    return { groups, items: rows.map((r) => ({ ...r, createdAt: r.createdAt!.toISOString() })) };
  };

  return {
    list: (owner) => read(owner, false),
    published: async (owner) => {
      const { groups, items } = await read(owner, true);
      return { groups, items: items.map(({ note: _, ...item }) => item) };
    },
    save: (owner, { kind, target, note, groups }) =>
      db.transaction(async (tx) => {
        const held = await tx
          .select({ groupId: bookmarkGroups.id })
          .from(bookmarkGroups)
          .where(and(eq(bookmarkGroups.userId, owner), inArray(bookmarkGroups.id, [...groups])));
        const others = tx
          .select({ id: bookmarkGroups.id })
          .from(bookmarkGroups)
          .where(and(eq(bookmarkGroups.userId, owner), notInArray(bookmarkGroups.id, [...groups])));
        await tx
          .delete(bookmarks)
          .where(
            and(
              eq(bookmarks.kind, kind),
              eq(bookmarks.target, target),
              inArray(bookmarks.groupId, others),
            ),
          );
        if (held.length === 0) return;
        await tx
          .insert(bookmarks)
          .values(held.map((group) => ({ ...group, kind, target, note })))
          .onConflictDoUpdate({
            target: [bookmarks.groupId, bookmarks.kind, bookmarks.target],
            set: { note },
          });
      }),
    createGroup: async (owner, name) => {
      const mine = eq(bookmarkGroups.userId, owner);
      const [same] = await db
        .select({ id: bookmarkGroups.id })
        .from(bookmarkGroups)
        .where(and(mine, eq(bookmarkGroups.name, name)));
      if (same) return true;
      const [held] = await db.select({ count: count() }).from(bookmarkGroups).where(mine);
      if ((held?.count ?? 0) >= MAX_GROUPS) return false;
      await db.insert(bookmarkGroups).values({ userId: owner, name }).onConflictDoNothing();
      return true;
    },
    updateGroup: (owner, id, change) =>
      db.transaction(async (tx) => {
        const mine = eq(bookmarkGroups.userId, owner);
        const [group] = await tx
          .select({ name: bookmarkGroups.name, public: bookmarkGroups.public })
          .from(bookmarkGroups)
          .where(and(mine, eq(bookmarkGroups.id, id)));
        if (!group) return "missing";
        const name = change.name ?? group.name;
        const [taken] = await tx
          .select({ id: bookmarkGroups.id })
          .from(bookmarkGroups)
          .where(and(mine, eq(bookmarkGroups.name, name), ne(bookmarkGroups.id, id)));
        if (taken) return "taken";
        await tx
          .update(bookmarkGroups)
          .set({ name, public: change.public ?? group.public })
          .where(eq(bookmarkGroups.id, id));
        return "updated";
      }),
    deleteGroup: async (owner, id) => {
      const deleted = await db
        .delete(bookmarkGroups)
        .where(and(eq(bookmarkGroups.id, id), eq(bookmarkGroups.userId, owner)))
        .returning({ id: bookmarkGroups.id });
      return deleted.length === 1;
    },
  };
}
