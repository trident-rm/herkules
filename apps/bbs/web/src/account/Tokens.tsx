/** Create and revoke the member's API tokens. A new token is shown once and kept only in this page. */
import { Alert, AlertDescription } from "@herkules/ui/components/alert";
import { Button } from "@herkules/ui/components/button";
import { Input } from "@herkules/ui/components/input";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ApiError } from "../api/client.ts";
import { formatDate } from "../lib/format.ts";
import { accountRoute } from "../routes.tsx";

const DOCS = "https://github.com/trident-rm/herkules/blob/main/apps/bbs/API.md";

function errorText(error: Error): string {
  if (error instanceof ApiError && error.code === "too_many_tokens") {
    return "令牌数量已达上限，请先撤销不用的令牌。";
  }
  if (error instanceof ApiError && error.status === 401) return "登录已过期，请重新登录。";
  return "操作失败，请稍后重试。";
}

export function Tokens() {
  const { api, q } = accountRoute.useRouteContext();
  const client = useQueryClient();
  const { data: tokens } = useSuspenseQuery(q.tokens());
  const [name, setName] = useState("");
  const refresh = () => client.invalidateQueries({ queryKey: q.tokens().queryKey });
  const create = useMutation({
    mutationFn: (label: string) => api.createToken(label),
    onSuccess: () => {
      setName("");
      return refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeToken(id),
    onSettled: refresh,
  });
  const error = create.error ?? revoke.error;

  return (
    <section className="mt-4 rounded-lg border border-line bg-surface px-[1.4rem] py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0">API 令牌</h2>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(name.trim());
          }}
        >
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="用途，例如 实验室脚本"
            aria-label="令牌名称"
            className="h-8 w-52"
          />
          <Button type="submit" size="sm" disabled={!name.trim() || create.isPending}>
            创建
          </Button>
        </form>
      </div>
      {error ? (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      ) : null}
      {create.data ? <Secret key={create.data.token.id} value={create.data.secret} /> : null}
      {tokens.length > 0 ? (
        <ul className="m-0 mt-4 list-none p-0">
          {tokens.map((token) => (
            <li key={token.id} className="flex items-center gap-4 border-t border-line-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="break-words text-ink">{token.name}</div>
                <div className="meta">
                  {token.prefix}… ·{" "}
                  {token.lastUsedAt ? `${formatDate(token.lastUsedAt)} 使用过` : "未使用"}
                </div>
              </div>
              <Button
                variant="ghost"
                size="xs"
                className="text-danger hover:text-danger"
                disabled={revoke.isPending}
                onClick={() => {
                  if (confirm(`撤销“${token.name}”？使用它的程序会立即失效。`)) {
                    revoke.mutate(token.id);
                  }
                }}
              >
                撤销
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <pre className="mt-4">
        <code>{`curl -H "Authorization: Bearer <令牌>" \\\n  "${location.origin}/api/v1/search?q=底盘"`}</code>
      </pre>
      <p className="mt-3 mb-0">
        <a href={DOCS}>接口文档</a>
      </p>
    </section>
  );
}

function Secret({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-4 rounded-md border border-line bg-surface-2 p-3">
      <p className="m-0">现在复制，之后不再显示。</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all select-all">{value}</code>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
        >
          {copied ? "已复制" : "复制"}
        </Button>
      </div>
    </div>
  );
}
