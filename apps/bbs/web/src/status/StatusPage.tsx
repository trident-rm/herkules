/** `/status`: three tiles over one snapshot. */
import { useSuspenseQuery } from "@tanstack/react-query";

import { usePageTitle } from "../shell/usePageTitle.ts";
import { statusRoute } from "../routes.tsx";
import { StatusTiles, stampText } from "./StatusTiles.tsx";

export function StatusPage() {
  usePageTitle("状态");
  const { q } = statusRoute.useRouteContext();
  const { data: status } = useSuspenseQuery(q.status());
  return (
    <div className="screen">
      <h1 className="screen-title">状态</h1>
      <StatusTiles status={status} />
      <p className="meta mt-2">本库导入于 {stampText(status.importedAt)}（北京时间）</p>
    </div>
  );
}
