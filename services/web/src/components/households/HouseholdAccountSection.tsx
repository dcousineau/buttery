import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { AtSign, CircleAlert, CircleCheck, RefreshCw } from "lucide-react";
import { type HouseholdAccountView, errorMessage, reconnectHouseholdAccount } from "#/lib/api";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Spinner } from "#/components/ui/spinner";
import { useHouseholdRefusals } from "./use-household-refusals";

/** The household's own account: its handle, and whether Buttery can still use it. */
export function HouseholdAccountSection({ householdId, account, isOwner }: { householdId: string; account: HouseholdAccountView; isOwner: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="display-title flex items-center gap-2 text-lg">
          <AtSign aria-hidden="true" className="size-5" />
          Household account
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {account.state === "none" ? (
          <p className="m-0 text-muted-foreground">No household account yet — its recipes are drafts.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 font-semibold break-all text-foreground" title={account.did}>
                {account.handle ? `@${account.handle}` : account.did}
              </span>
              {account.state === "active" ? (
                <Badge variant="secondary" size="xs">
                  <CircleCheck aria-hidden="true" />
                  Connected
                </Badge>
              ) : (
                <Badge variant="outline" size="xs">
                  <CircleAlert aria-hidden="true" />
                  Needs reconnecting
                </Badge>
              )}
            </div>
            {account.state === "active" ? (
              <p className="m-0 text-muted-foreground">
                {account.connectedByHandle ? `Buttery is connected to it through @${account.connectedByHandle}.` : "Buttery is connected to it through one of its owners."}
              </p>
            ) : (
              <Reconnect householdId={householdId} isOwner={isOwner} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Reconnect({ householdId, isOwner }: { householdId: string; isOwner: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { accepted, reauthDialog } = useHouseholdRefusals(setError);

  async function onReconnect() {
    setError(null);
    setPending(true);
    try {
      if (accepted(await reconnectHouseholdAccount(householdId))) await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="m-0 text-pretty text-muted-foreground">
        The owner Buttery was connected through left or changed role, or the connection lapsed. Joining, renaming and changing roles are paused, and recipe changes are kept in
        Buttery alone, until {isOwner ? "you reconnect it." : "an owner reconnects it."}
      </p>
      {isOwner ? (
        <Button size="sm" className="self-start" disabled={pending} onClick={() => void onReconnect()}>
          {pending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" aria-hidden="true" />}
          {pending ? "Reconnecting…" : "Reconnect household account"}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      {reauthDialog}
    </>
  );
}
