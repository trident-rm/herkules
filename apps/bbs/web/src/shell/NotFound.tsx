/** One not-found rendering: the root notFoundComponent and screens whose query returned null. */
import { Button } from "@herkules/ui/components/button";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** `official` is the forum's own copy, for a document this site does not hold. */
export function NotFound({
  title = "页面不存在",
  official,
}: {
  title?: ReactNode;
  official?: string;
}) {
  return (
    <section className="screen" data-not-found>
      <h1 className="screen-title">{title}</h1>
      <div className="mt-5 flex flex-wrap gap-3">
        {official && (
          <Button asChild>
            <a href={official}>在官方论坛打开</a>
          </Button>
        )}
        <Button variant="outline" asChild>
          <Link to="/">首页</Link>
        </Button>
      </div>
    </section>
  );
}
