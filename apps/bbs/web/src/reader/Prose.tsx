import { useRouter } from "@tanstack/react-router";
import { useCallback, type MouseEvent } from "react";

/** A link that is an image wrapper, not a destination, still opens the lightbox. */
const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?|#|$)/i;

/** Links `prose.ts` rewrote to our own pages. */
const LOCAL = /^\/(?:articles?|wiki)\//;

/**
 * The article body. The HTML was sanitised at import and post-processed by
 * `prepareProse`, so it is injected as-is; the only behaviour added here is one
 * delegated click handler, which is why there are no per-node React elements:
 *
 *  - a link into this library goes through the router instead of reloading the page,
 *  - an image opens the lightbox.
 *
 * Modified clicks (new tab, download) are left to the browser.
 */
export function Prose({
  html,
  onImage,
}: {
  html: string;
  onImage: (src: string, alt: string, original?: string) => void;
}) {
  const router = useRouter();
  const onClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as Element;

      const img = target.closest("img");
      if (img) {
        const wrapper = img.closest("a");
        // A picture linking somewhere else is a link first, a picture second.
        const { original } = img.dataset;
        if (!wrapper || wrapper.href === original || IMAGE_URL.test(wrapper.href)) {
          event.preventDefault();
          onImage(img.currentSrc || img.src, img.alt || img.title || "", original);
          return;
        }
      }

      const anchor = target.closest("a");
      if (!anchor?.href) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (!LOCAL.test(url.pathname)) return;
      event.preventDefault();
      router.history.push(url.pathname);
    },
    [router, onImage],
  );

  return <div className="prose" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
