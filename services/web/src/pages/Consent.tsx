/**
 * /consent?<signed query> — the grant as three rows: application, resources, account.
 * Better Auth sends here with the original authorize parameters signed;
 * we answer with the same query so nothing about the request is ours to trust.
 */
import { Avatar, AvatarFallback, AvatarImage } from "@herkules/ui/components/avatar";
import { Button } from "@herkules/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { resourceName } from "../format.ts";
import { Actions, CenteredCard, Lede, Loading, PageTitle } from "../layout.tsx";
import { ErrorNotice } from "../notices.tsx";
import { readOAuthPageQuery } from "../oauth-query.ts";
import { HardRedirect, useSession } from "../session.tsx";

export function ConsentPage() {
  const { api, session } = useSession();
  const { continuation } = readOAuthPageQuery();
  const params = new URLSearchParams(continuation);

  const clientId = params.get("client_id") ?? "";
  const resources = params.getAll("resource");
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  const ready = !!session && !!clientId && !!continuation;

  const client = useQuery({
    queryKey: ["public-client", clientId],
    queryFn: () => api.publicClient(clientId).catch(() => null),
    enabled: ready,
  });
  const registry = useQuery({
    queryKey: ["registry"],
    queryFn: () => api.registry(),
    enabled: ready,
  });
  const answer = useMutation({
    mutationFn: async (accept: boolean) => {
      if (!continuation) throw new Error("The authorization request is missing its signature.");
      const r = await api.consent(accept, continuation);
      const url = r.url ?? r.redirect_uri;
      if (!url) throw new Error("The authorization server returned no redirect.");
      return url;
    },
    onSuccess: (url) => {
      location.href = url;
    },
  });

  if (session === undefined) return <Loading />;
  if (session === null)
    return <HardRedirect to={continuation ? `/login?${continuation}` : "/login"} />;
  if (!clientId || !continuation)
    return (
      <CenteredCard>
        <PageTitle>Nothing to approve</PageTitle>
        <Lede>
          This page is opened by an application asking for access. Start the connection from your
          editor or client again.
        </Lede>
      </CenteredCard>
    );

  const titleOf = (audience: string) =>
    registry.data?.resources.find((e) => e.audience === audience)?.title ?? resourceName(audience);
  const clientName = client.data?.client_name ?? `client ${clientId}`;
  const busy = answer.isPending || answer.isSuccess;

  return (
    <CenteredCard>
      <PageTitle>Allow {clientName}?</PageTitle>
      <Lede className="mb-4">
        {clientName} is asking to act as you
        {scopes.includes("offline_access") ? " and stay connected until you disconnect it" : ""}.
      </Lede>
      <dl className="m-0 rounded-md border border-line text-sm" aria-label="What will be granted">
        <Row label="Application">
          <Named name={clientName} id={clientId} />
        </Row>
        <Row label="Access to">
          {resources.length === 0 ? (
            <Named name="Your account" />
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0">
              {resources.map((r) => (
                <li key={r}>
                  <Named name={titleOf(r)} id={r} />
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label="As">
          <span className="flex min-w-0 items-center gap-2">
            <Avatar size="sm">
              <AvatarImage src={session.user.image ?? undefined} alt="" />
              <AvatarFallback>{session.user.name.slice(0, 1)}</AvatarFallback>
            </Avatar>
            <span className="truncate font-medium">{session.user.name}</span>
          </span>
        </Row>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        You can disconnect it any time from Settings.
      </p>
      <ErrorNotice error={answer.error} />
      <Actions className="grid grid-cols-2">
        <Button variant="outline" onClick={() => answer.mutate(false)} disabled={busy}>
          {answer.variables === false && busy ? "Denying…" : "Deny"}
        </Button>
        <Button onClick={() => answer.mutate(true)} disabled={busy}>
          {answer.variables === true && busy ? "Allowing…" : "Allow"}
        </Button>
      </Actions>
    </CenteredCard>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-b border-line-2 px-3 py-2.5 last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </div>
  );
}

function Named({ name, id }: { name: string; id?: string }) {
  return (
    <>
      <div className="font-medium wrap-anywhere">{name}</div>
      {id && <div className="font-mono text-xs text-muted-foreground wrap-anywhere">{id}</div>}
    </>
  );
}
