import { Page, Container, Stack } from "#/components/ui/layout";
import { useId, useState } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { Check, Users } from "lucide-react";
import { listMyHouseholds } from "#/lib/api";
import { switchActiveHousehold } from "#/lib/api";
import { errorMessage } from "#/lib/api";
import { refreshSession } from "#/lib/auth-client";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import { Spinner } from "#/components/ui/spinner";
import { seo } from "#/lib/seo";
import type { HouseholdSummary } from "#/lib/api";

/** The multi-household picker (§5). Reached from the §5 state machine (2+ live
 * memberships, no active) and from the account menu at any time. */
export const Route = createFileRoute("/households/switch")({
  loader: async () => {
    const households = await listMyHouseholds();
    if (households.length === 0) throw redirect({ to: "/onboarding" });
    return { households };
  },
  head: () => ({ meta: seo({ title: "Choose a household · Buttery", description: "Switch between your households." }) }),
  component: PickerPage,
});

function PickerPage() {
  const { households } = Route.useLoaderData();
  return (
    <Page>
      <Container size="form">
        <Stack className="rise-in">
          <header className="flex flex-col items-start">
            <Badge variant="secondary" className="mb-3">
              Your households
            </Badge>
            <h1 className="m-0 text-page-title wrap-anywhere">Choose a household</h1>
            <p className="mt-3 mb-0 text-sm text-muted-foreground sm:text-base">Pick which household to work in. You can switch again anytime from the account menu.</p>
          </header>

          <div className="flex flex-col gap-3">
            {households.map((h) => (
              <PickerCard key={h.id} household={h} />
            ))}
          </div>

          <p className="m-0 text-center text-xs text-muted-foreground">
            Need a new one?{" "}
            <Link to="/onboarding" className="font-semibold text-primary underline underline-offset-4">
              Get started
            </Link>
          </p>
        </Stack>
      </Container>
    </Page>
  );
}

function PickerCard({ household }: { household: HouseholdSummary }) {
  const navigate = useNavigate();
  const nameId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onChoose() {
    setError(null);
    setPending(true);
    try {
      await switchActiveHousehold(household.id);
      // The server moved `session.active_household_id`; better-auth's client
      // store has no idea, because this was a plain server function and not one
      // of its own endpoints. Refresh it *before* navigating: this is an SPA
      // navigation, so nothing else re-reads the session, and until it lands the
      // cache partition — and with it the persister's `buster` — still names the
      // previous household. Anything the new household fetches in that window is
      // written to disk under the old buster and thrown away unread (§2.4, §4.5).
      await refreshSession();
      await navigate({ to: "/household" });
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 flex items-center gap-2 text-base font-bold text-foreground">
            <span id={nameId}>{household.name}</span>
            <Badge variant={household.role === "owner" ? "secondary" : "outline"}>{household.role}</Badge>
          </p>
          <p className="m-0 flex items-center gap-1 text-sm text-muted-foreground">
            <Users aria-hidden="true" className="size-3.5" />
            {household.memberCount} {household.memberCount === 1 ? "member" : "members"}
          </p>
          {error ? (
            <p role="alert" className="m-0 mt-1 text-sm font-semibold text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <Button onClick={onChoose} pending={pending} aria-describedby={nameId}>
          {pending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" aria-hidden="true" />}
          Enter
        </Button>
      </CardContent>
    </Card>
  );
}
