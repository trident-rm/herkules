import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";

import type { BookmarkState } from "../../../src/bookmarks.ts";
import { ApiError, type BbsApi } from "../api/client.ts";

/** The signed-in member's bookmarks; undefined while loading and for nobody. */
export function useBookmarks(): BookmarkState | undefined {
  const { q } = useRouteContext({ from: "__root__" });
  const { data } = useQuery(q.viewer());
  return useQuery({ ...q.bookmarks(), enabled: Boolean(data?.viewer) }).data;
}

interface Write {
  readonly send: (api: BbsApi) => Promise<BookmarkState>;
  /** What to show until the server answers. */
  readonly preview?: (state: BookmarkState) => BookmarkState;
}

/** Writes run one at a time, so a slow first tick cannot undo a quick second one. */
export function useBookmarkWrite() {
  const { api, q } = useRouteContext({ from: "__root__" });
  const client = useQueryClient();
  const { queryKey } = q.bookmarks();
  return useMutation({
    mutationKey: queryKey,
    scope: { id: "bookmarks" },
    mutationFn: ({ send }: Write) => send(api),
    onMutate: async ({ preview }) => {
      await client.cancelQueries({ queryKey });
      if (preview) client.setQueryData(queryKey, (state) => state && preview(state));
    },
    onSuccess: (state) => {
      // A write still waiting has shown its result already; its own answer will follow.
      if (client.isMutating({ mutationKey: queryKey }) === 1) client.setQueryData(queryKey, state);
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
}

export function writeError(error: Error): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "登录已过期，请重新登录";
    if (error.code === "name_taken") return "已有同名分组";
    if (error.code === "too_many_groups") return "分组数量已达上限";
    if (error.status === 400) return "内容过长或含有特殊字符";
  }
  return "保存失败，请重试";
}
