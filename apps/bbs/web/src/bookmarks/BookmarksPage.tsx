/** `/bookmarks`: the member's groups and what they hold. */
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@herkules/ui/components/alert-dialog";
import { Button } from "@herkules/ui/components/button";
import { Input } from "@herkules/ui/components/input";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Globe, Library, Lock, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";

import type { BookmarkGroup } from "../../../src/bookmarks.ts";
import { bookmarksRoute } from "../routes.tsx";
import { Segmented, SEGMENT } from "../shell/Segmented.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { BookmarkButton, Visibility } from "./BookmarkButton.tsx";
import { BookmarkList, useSources } from "./BookmarkList.tsx";
import { useBookmarkWrite, writeError } from "./useBookmarks.ts";

export function BookmarksPage() {
  usePageTitle("我的收藏");
  const { q } = bookmarksRoute.useRouteContext();
  const { data } = useSuspenseQuery(q.viewer());
  return (
    <div className="screen [--measure:1080px]">
      <div className="mb-5 flex items-baseline justify-between gap-4">
        <h1 className="screen-title">我的收藏</h1>
        {data.viewer && (
          <Link className="text-[13px]" to="/u/$id" params={{ id: data.viewer.id }}>
            公开主页
          </Link>
        )}
      </div>
      {data.viewer ? (
        <Groups />
      ) : (
        <Button asChild>
          <a href="/login?next=%2Fbookmarks">登录</a>
        </Button>
      )}
    </div>
  );
}

const GROUP =
  "flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] whitespace-nowrap text-muted-foreground hover:bg-surface-2 hover:text-ink data-on:bg-surface-2 data-on:font-medium data-on:text-ink";

function Groups() {
  const { q } = bookmarksRoute.useRouteContext();
  const { data: state } = useSuspenseQuery(q.bookmarks());
  const { group: chosen } = bookmarksRoute.useSearch();
  const sources = useSources(state.items);
  const group = state.groups.find(({ id }) => id === chosen);
  const within = (id: string) => state.items.filter((item) => item.groups.includes(id));

  return (
    <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 md:grid-cols-[200px_minmax(0,1fr)]">
      <nav
        aria-label="收藏分组"
        className="flex gap-0.5 max-md:-mx-1 max-md:overflow-x-auto md:flex-col"
      >
        <Link to="/bookmarks" search={{}} className={GROUP} data-on={!group || undefined}>
          <Library className="size-3.5 flex-none" />
          <span className="flex-1">全部</span>
          <span>{state.items.length}</span>
        </Link>
        {state.groups.map(({ id, name, public: open }) => (
          <Link
            key={id}
            to="/bookmarks"
            search={{ group: id }}
            className={GROUP}
            data-on={id === group?.id || undefined}
          >
            <Visibility open={open} />
            <span className="min-w-0 flex-1 truncate max-md:max-w-40">{name}</span>
            <span>{within(id).length}</span>
          </Link>
        ))}
      </nav>
      <section className="min-w-0">
        {group && <GroupHeading key={group.id} group={group} />}
        <BookmarkList
          items={group ? within(group.id) : state.items}
          sources={sources}
          groupNames={group ? undefined : new Map(state.groups.map(({ id, name }) => [id, name]))}
          action={({ kind, target }) => <BookmarkButton kind={kind} target={target} />}
        />
      </section>
    </div>
  );
}

function GroupHeading({ group }: { group: BookmarkGroup }) {
  const write = useBookmarkWrite();
  const navigate = useNavigate();
  const [name, setName] = useState<string | null>(null);
  const change = (next: { name?: string; public?: boolean }) =>
    write.mutate({
      send: (api) => api.updateGroup(group.id, next),
      preview: (state) => ({
        ...state,
        groups: state.groups.map((other) =>
          other.id === group.id ? { ...other, ...next } : other,
        ),
      }),
    });
  const rename = () => {
    const next = name?.trim();
    if (next && next !== group.name) change({ name: next });
    setName(null);
  };

  return (
    <div className="mb-3">
      <div className="flex h-8 items-center gap-1">
        {name === null ? (
          <>
            <h2 className="mr-1 truncate text-lg font-semibold">{group.name}</h2>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label="重命名"
              onClick={() => setName(group.name)}
            >
              <Pencil />
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label="删除分组"
                >
                  <Trash2 />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent size="sm" aria-describedby={undefined}>
                <AlertDialogHeader>
                  <AlertDialogTitle>删除“{group.name}”？</AlertDialogTitle>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={() => {
                      write.mutate({ send: (api) => api.deleteGroup(group.id) });
                      void navigate({ to: "/bookmarks", search: {}, replace: true });
                    }}
                  >
                    删除
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : (
          <form
            className="min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              rename();
            }}
          >
            <Input
              autoFocus
              className="h-8 max-w-64"
              aria-label="分组名称"
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={rename}
              onKeyDown={(event) => event.key === "Escape" && setName(null)}
            />
          </form>
        )}
        <Segmented label="谁可以看" className="ml-auto flex-none">
          {[false, true].map((open) => (
            <button
              key={String(open)}
              type="button"
              className={`${SEGMENT} gap-1.5`}
              aria-pressed={group.public === open}
              data-on={group.public === open || undefined}
              onClick={() => group.public !== open && change({ public: open })}
            >
              {open ? <Globe className="size-3.5" /> : <Lock className="size-3.5" />}
              {open ? "公开" : "私密"}
            </button>
          ))}
        </Segmented>
      </div>
      {write.error && (
        <p role="alert" className="mt-1 text-[13px] text-destructive">
          {writeError(write.error)}
        </p>
      )}
    </div>
  );
}
