import { useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { AtmosphereIcon } from "#/components/ui/atmosphere-icon";
import { CircleAlert, CircleCheck, RefreshCw, UserPlus } from "lucide-react";
import {
  type AccountStanding,
  type ConvertedHousehold,
  type HouseholdAccountView,
  type UnsyncedCount,
  errorMessage,
  joinHouseholdGroup,
  reconnectHouseholdAccount,
  retryHouseholdSync,
} from "#/lib/api";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Spinner } from "#/components/ui/spinner";
import { ConvertToGroup } from "./ConvertToGroup";
import { useHouseholdRefusals } from "./use-household-refusals";

const GROUPS_URL = "https://www.atmospheregroups.org/";

/** The household's own account: its handle, and whether Buttery can still use it. */
export function HouseholdAccountSection({
  householdId,
  name,
  account,
  isOwner,
  initialHandle,
}: {
  householdId: string;
  name: string;
  account: HouseholdAccountView;
  isOwner: boolean;
  /** A handle picked for converting this household, before a trip through re-authorization. */
  initialHandle?: string;
}) {
  const [converted, setConverted] = useState<ConvertedHousehold | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-section-title flex items-center gap-2">
          <AtmosphereIcon aria-hidden="true" className="size-5" />
          Household account
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {account.state === "none" ? (
          isOwner ? (
            <ConvertToGroup
              householdId={householdId}
              name={name}
              initialHandle={initialHandle}
              unfinishedHandle={account.unfinishedHandle}
              preview={account.preview}
              onConverted={setConverted}
            />
          ) : (
            <p className="m-0 text-pretty text-muted-foreground">No household account yet, so its recipes are drafts. An owner can convert this household to a group here.</p>
          )
        ) : (
          <>
            {converted ? <Converted result={converted} /> : null}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-muted-foreground">{account.handle ? "Groups handle" : "Groups account"}</span>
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
            {account.you === "can_join" || account.you === "needs_sign_in" ? <JoinGroup householdId={householdId} standing={account.you} /> : null}
            {account.unsynced.recipes + account.unsynced.collections > 0 ? <Unsynced householdId={householdId} initial={account.unsynced} /> : null}
            <p className="m-0 text-pretty text-muted-foreground">
              Your household is a group on{" "}
              <a href={GROUPS_URL} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4 hover:text-foreground">
                Atmosphere Groups
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              . Its Groups handle can’t be changed yet. Changing it, to a domain of your own for example, will come in a future update to Buttery.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** What converting did, and who still has to do something. Takes focus from the button it replaces. */
function Converted({ result }: { result: ConvertedHousehold }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} className="flex flex-col gap-1 rounded-lg border-2 border-border bg-muted/40 p-3 text-pretty focus-control">
      <p className="m-0 font-semibold text-foreground">Converted. This household is a group now.</p>
      <p className="m-0 text-muted-foreground">Its draft recipes are being turned into household recipes.</p>
      {result.waiting.length > 0 ? (
        <p className="m-0 text-muted-foreground">
          Not in the group yet: {result.waiting.join(", ")}. They can join from this page once they sign in to Buttery again, and are members in Buttery only until then.
        </p>
      ) : null}
      {result.failed.length > 0 ? <p className="m-0 text-muted-foreground">Couldn’t be added just now: {result.failed.join(", ")}. They can join from this page.</p> : null}
    </div>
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
        <Button size="sm" className="self-start" pending={pending} onClick={() => void onReconnect()}>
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

/** For a member who is not in the household's group yet. */
function JoinGroup({ householdId, standing }: { householdId: string; standing: Exclude<AccountStanding, "in" | null> }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { accepted, reauthDialog } = useHouseholdRefusals(setError);

  async function onJoin() {
    setError(null);
    setPending(true);
    try {
      if (accepted(await joinHouseholdGroup(householdId))) await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="m-0 text-pretty text-muted-foreground">
        You’re a member here in Buttery but not in the household’s group yet, so your changes wait in Buttery until you join.
        {standing === "needs_sign_in" ? " Buttery asks you to sign in again first." : null}
      </p>
      <Button size="sm" className="self-start" pending={pending} onClick={() => void onJoin()}>
        {pending ? <Spinner data-icon="inline-start" /> : <UserPlus data-icon="inline-start" aria-hidden="true" />}
        {pending ? "Joining…" : "Join household group"}
      </Button>
      {error ? (
        <p role="alert" className="m-0 font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      {reauthDialog}
    </>
  );
}

function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function unsyncedText({ recipes, collections }: UnsyncedCount) {
  const parts = [recipes ? count(recipes, "recipe", "recipes") : null, collections ? count(collections, "collection", "collections") : null].filter(Boolean);
  return parts.join(" and ");
}

/** Recipes and collections the household space doesn't have yet, and a way to send them now. */
function Unsynced({ householdId, initial }: { householdId: string; initial: UnsyncedCount }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function onRetry() {
    setError(null);
    setStatus("");
    setPending(true);
    try {
      const left = await retryHouseholdSync(householdId);
      setStatus(left.recipes + left.collections === 0 ? "Everything is in the household account now." : `Still waiting: ${unsyncedText(left)}.`);
      await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="m-0 text-pretty text-muted-foreground">
        {unsyncedText(initial)} {initial.recipes + initial.collections === 1 ? "isn’t" : "aren’t"} in the household account yet. Buttery keeps trying on its own.
      </p>
      <Button size="sm" variant="outline" className="self-start" pending={pending} onClick={() => void onRetry()}>
        {pending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" aria-hidden="true" />}
        {pending ? "Trying again…" : "Try again"}
      </Button>
      <p role="status" className="m-0 text-muted-foreground">
        {status}
      </p>
      {error ? (
        <p role="alert" className="m-0 font-semibold text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
