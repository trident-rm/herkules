/** Puts one item into the member's groups. Renders nothing for a reader who is not signed in. */
import { Button } from "@herkules/ui/components/button";
import { Checkbox } from "@herkules/ui/components/checkbox";
import { Input } from "@herkules/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@herkules/ui/components/popover";
import { cn } from "@herkules/ui/lib/utils";
import { Bookmark, Globe, Lock } from "lucide-react";
import { useState } from "react";

import { same, withBookmark, type Target } from "./model.ts";
import { useBookmarks, useBookmarkWrite, writeError } from "./useBookmarks.ts";

export function Visibility({ open, className }: { open: boolean; className?: string }) {
  const Icon = open ? Globe : Lock;
  return (
    <Icon
      className={cn("size-3.5 flex-none text-muted-foreground", className)}
      aria-label={open ? "公开" : "私密"}
    />
  );
}

/** `text` is for a page's own button; rows show the icon alone. */
export function BookmarkButton({
  kind,
  target,
  text = false,
  className,
}: Target & { text?: boolean; className?: string }) {
  const state = useBookmarks();
  const write = useBookmarkWrite();
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  if (!state) return null;

  const held = state.items.find(same({ kind, target }));
  const groups = held?.groups ?? [];
  const save = (item: { groups: string[]; note: string }) => {
    const next = { kind, target, ...item };
    write.mutate({
      send: (api) => api.saveBookmark(next),
      preview: (current) => withBookmark(current, next),
    });
  };
  const create = (label: string) => {
    setName("");
    write.mutate({
      send: async (api) => {
        const created = await api.createGroup(label);
        const id = created.groups.find((group) => group.name === label)!.id;
        const now = created.items.find(same({ kind, target }));
        return api.saveBookmark({
          kind,
          target,
          note: now?.note ?? "",
          groups: [...new Set([...(now?.groups ?? []), id])],
        });
      },
    });
  };
  const onOpenChange = (open: boolean) => {
    if (!open && held && note !== null && note.trim() !== held.note) {
      save({ groups, note: note.trim() });
    }
    setNote(null);
    if (open) write.reset();
  };

  const icon = <Bookmark className={cn(held && "fill-current text-accent")} />;
  const label = held ? "已收藏" : "收藏";
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {text ? (
          <Button variant="outline" size="sm" className={className}>
            {icon}
            {label}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("text-muted-foreground", className)}
            aria-label={label}
          >
            {icon}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-1.5">
        <div className="max-h-64 overflow-y-auto">
          {state.groups.map((group) => (
            <label
              key={group.id}
              className="flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-surface-2"
            >
              <Checkbox
                checked={groups.includes(group.id)}
                onCheckedChange={(on) =>
                  save({
                    note: note?.trim() ?? held?.note ?? "",
                    groups: on ? [...groups, group.id] : groups.filter((id) => id !== group.id),
                  })
                }
              />
              <span className="min-w-0 flex-1 truncate">{group.name}</span>
              <Visibility open={group.public} />
            </label>
          ))}
        </div>
        <form
          className="mt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) create(name.trim());
          }}
        >
          <Input
            className="h-8"
            aria-label="新建分组"
            placeholder="新建分组，回车"
            maxLength={80}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </form>
        {held && (
          <Input
            className="mt-1.5 h-8"
            aria-label="备注"
            placeholder="备注"
            maxLength={500}
            autoComplete="off"
            value={note ?? held.note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
        {write.error && (
          <p role="alert" className="px-2 pt-1.5 text-[13px] text-destructive">
            {writeError(write.error)}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
