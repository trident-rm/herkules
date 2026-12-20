import { Button } from "@herkules/ui/components/button";
import { useEffect, useRef } from "react";

/** Start fetching the next page this far before the sentinel scrolls into view. */
const PREFETCH_MARGIN = "800px 0px";

const MORE = "flex flex-col items-center gap-2.5 pt-7 pb-12";

/**
 * The end of a list that has more rows, two ways: a sentinel the observer
 * watches, and a button for browsers without `IntersectionObserver` (and for
 * keyboard users, who never scroll it into view). After a failure only the
 * button retries; a sentinel still in view would hammer the server.
 */
export function LoadMore({
  isFetching = false,
  failed = false,
  onMore,
}: {
  isFetching?: boolean;
  failed?: boolean;
  onMore: () => void;
}) {
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || isFetching || failed || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMore();
      },
      { rootMargin: PREFETCH_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [isFetching, failed, onMore]);

  return (
    <div className={MORE} role="status" aria-live="polite">
      <div ref={sentinel} className="h-px" aria-hidden="true" />
      <Button variant="outline" onClick={onMore} disabled={isFetching}>
        {isFetching ? "加载中…" : failed ? "加载失败，重试" : "加载更多"}
      </Button>
    </div>
  );
}
