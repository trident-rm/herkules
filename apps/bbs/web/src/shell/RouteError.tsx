/**
 * Per-route error boundary (applied by routes.tsx), so a failed fetch never
 * replaces the header. `ApiError` carries the server's own `error_description`;
 * anything else gets one generic line rather than a stack trace.
 */
import { Button } from "@herkules/ui/components/button";
import { Link, useRouter } from "@tanstack/react-router";

import { ApiError } from "../api/client.ts";

const GENERIC = "请求没有完成，请稍后重试。";

export function RouteError({ error }: { error: unknown }) {
  const router = useRouter();
  return (
    <section className="screen" role="alert">
      <h1 className="screen-title">出错了</h1>
      <p className="mt-1.5 text-ink-2">{error instanceof ApiError ? error.message : GENERIC}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button onClick={() => void router.invalidate()}>重试</Button>
        <Button variant="outline" asChild>
          <Link to="/">首页</Link>
        </Button>
      </div>
    </section>
  );
}
