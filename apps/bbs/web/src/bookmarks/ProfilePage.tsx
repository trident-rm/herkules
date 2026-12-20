/** `/u/{id}`: a member's public groups, for signed-in members. */
import { Avatar, AvatarFallback, AvatarImage } from "@herkules/ui/components/avatar";
import { Button } from "@herkules/ui/components/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookMarked } from "lucide-react";

import { imagePath } from "../lib/images.ts";
import { profileRoute } from "../routes.tsx";
import { NotFound } from "../shell/NotFound.tsx";
import { usePageTitle } from "../shell/usePageTitle.ts";
import { BookmarkList, useSources } from "./BookmarkList.tsx";
import { resolve, type Sources, type Target } from "./model.ts";

export function ProfilePage() {
  const { id } = profileRoute.useParams();
  const { q } = profileRoute.useRouteContext();
  const { data } = useSuspenseQuery(q.viewer());
  if (data.viewer) return <Profile key={id} id={id} />;
  return (
    <div className="screen">
      <Button asChild>
        <a href={`/login?next=${encodeURIComponent(`/u/${id}`)}`}>登录后查看</a>
      </Button>
    </div>
  );
}

function Profile({ id }: { id: string }) {
  const { q } = profileRoute.useRouteContext();
  const { data: profile } = useSuspenseQuery(q.profile(id));
  const { group: chosen } = profileRoute.useSearch();
  const sources = useSources(profile?.items ?? []);
  usePageTitle(profile?.displayName ?? null);
  if (!profile) return <NotFound title="没有这位成员" />;
  const within = (group: string) => profile.items.filter((item) => item.groups.includes(group));
  const shown = profile.groups.find((group) => group.id === chosen) ?? profile.groups[0];

  return (
    <div className="screen [--measure:860px]">
      <header className="mb-6 flex items-center gap-3.5">
        <Avatar size="lg" className="size-12 border bg-surface-2">
          {profile.avatarUrl && <AvatarImage src={profile.avatarUrl} alt="" />}
          <AvatarFallback>{[...profile.displayName][0]}</AvatarFallback>
        </Avatar>
        <h1 className="screen-title">{profile.displayName}</h1>
      </header>
      {shown ? (
        <>
          <nav
            aria-label="公开的分组"
            className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
          >
            {profile.groups.map((group) => {
              const items = within(group.id);
              return (
                <Link
                  key={group.id}
                  to="/u/$id"
                  params={{ id }}
                  search={{ group: group.id }}
                  resetScroll={false}
                  data-on={group === shown || undefined}
                  className="overflow-hidden rounded-lg border bg-surface hover:border-line data-on:border-accent"
                >
                  <Covers items={items} sources={sources} />
                  <span className="flex justify-between gap-2 px-3 py-2">
                    <span className="truncate font-medium text-ink">{group.name}</span>
                    <span className="text-muted-foreground">{items.length}</span>
                  </span>
                </Link>
              );
            })}
          </nav>
          <BookmarkList items={within(shown.id)} sources={sources} />
        </>
      ) : (
        <p className="text-muted-foreground">没有公开的分组</p>
      )}
    </div>
  );
}

/** The first two covers in a group. */
function Covers({ items, sources }: { items: readonly Target[]; sources: Sources }) {
  const covers = items
    .flatMap((item) => {
      const found = resolve(item, sources);
      return found.kind === "article" && found.article.cover ? [found.article.cover] : [];
    })
    .slice(0, 2);
  return (
    <span className="flex h-20 gap-px bg-surface-2">
      {covers.map((cover) => (
        <img
          key={cover}
          className="h-full min-w-0 flex-1 bg-white object-cover"
          src={imagePath(cover, 480)}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(event) => (event.currentTarget.hidden = true)}
        />
      ))}
      {covers.length === 0 && <BookMarked className="m-auto size-5 text-muted-foreground" />}
    </span>
  );
}
