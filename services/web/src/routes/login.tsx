import { Page, Container, Stack } from "#/components/ui/layout";
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { AtmosphereAccountLink } from "#/components/AtmosphereAccountLink";
import { HandleAutocomplete } from "#/components/HandleAutocomplete";
import { authClient, signOutAndGoHome, useHydratedSession } from "../lib/auth-client";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "#/components/ui/field";
import { Skeleton } from "#/components/ui/skeleton";
import { Spinner } from "#/components/ui/spinner";
import { seo } from "../lib/seo";
import type { FormEvent } from "react";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { auth_error?: string } => (typeof search.auth_error === "string" ? { auth_error: search.auth_error } : {}),
  head: () => ({
    meta: seo({ title: "Sign in · Buttery", description: "Sign in to Buttery with your Atmosphere account." }),
  }),
  component: LoginPage,
});

function LoginPage() {
  return (
    <Page>
      <Container size="compact">
        <Stack className="rise-in">
          <header className="flex flex-col items-start">
            <Badge variant="secondary" className="mb-3">
              Sign in
            </Badge>
            <h1 className="m-0 text-page-title wrap-anywhere">Welcome to the pantry</h1>
            <p className="mt-3 mb-0 text-sm text-muted-foreground sm:text-base">
              Your published recipes live on <strong className="text-foreground">your own Atmosphere account</strong>. Sign in with your handle to open your pantry.
            </p>
          </header>

          <SignInCard />

          <CreateAccountCard />
        </Stack>
      </Container>
    </Page>
  );
}

function CreateAccountCard() {
  return (
    <Card size="sm" className="bg-secondary text-secondary-foreground">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="display-title text-lg">
          Need an account?
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        <p className="m-0 text-sm text-secondary-foreground">
          Buttery uses existing Atmosphere accounts rather than creating another password to remember. A free Bluesky account gives you a handle that works right away.
        </p>
        <Button
          variant="outline"
          className="h-auto min-h-(--control-h) max-w-full py-1 whitespace-normal"
          render={<a href="https://bsky.app" target="_blank" rel="noreferrer" />}
          nativeButton={false}
        >
          Create an account with Bluesky
          <ExternalLink data-icon="inline-end" aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  );
}

function SignInCard() {
  const { data: session, isPending } = useHydratedSession();
  const { auth_error: authError } = Route.useSearch();
  const [handle, setHandle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!handle.trim()) return;
    setError(null);
    setPending(true);
    const { data, error: signInError } = await authClient.atproto.signIn({
      handle: handle.trim(),
    });
    if (signInError || !data?.url) {
      setError(signInError?.message ?? "Sign-in failed");
      setPending(false);
      return;
    }
    // Hand the browser to the atproto authorization server; it returns to
    // /api/auth/atproto/callback which sets the session cookie.
    window.location.href = data.url;
  }

  const failureMessage = error ?? (authError ? "Sign-in was not completed. Try again." : null);

  if (isPending) {
    return (
      <Card>
        <CardContent>
          <Skeleton className="h-9 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (session) {
    return (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2} className="display-title text-xl">
            You're signed in
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-4">
          <p className="m-0 text-sm">
            Signed in as <code className="break-all">{session.user.name}</code>
          </p>
          <div className="flex flex-wrap gap-3">
            <Button render={<Link to="/household" />} nativeButton={false}>
              Go to your pantry
            </Button>
            <Button variant="outline" onClick={() => void signOutAndGoHome()}>
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="display-title text-xl">
          Sign in with your handle
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit}>
          <FieldGroup>
            <Field data-invalid={failureMessage ? true : undefined}>
              <FieldLabel htmlFor="atproto-handle">Atmosphere handle</FieldLabel>
              <HandleAutocomplete
                id="atproto-handle"
                value={handle}
                onValueChange={setHandle}
                aria-invalid={failureMessage ? true : undefined}
                aria-describedby={failureMessage ? "atproto-handle-error atproto-handle-hint" : "atproto-handle-hint"}
                aria-required="true"
              />
            </Field>
          </FieldGroup>
          <p id="atproto-handle-hint" className="mt-2 mb-0 text-xs text-muted-foreground">
            The handle from your account host — for most people that's a Bluesky handle like <code>alice.bsky.social</code>.
          </p>
          <p className="mt-2 mb-0 text-sm">
            <AtmosphereAccountLink />
          </p>
          <Button type="submit" pending={pending} className="mt-4">
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {pending ? "Redirecting…" : "Sign in"}
          </Button>
          {failureMessage && (
            <p id="atproto-handle-error" role="alert" className="mt-3 mb-0 text-sm font-semibold text-destructive">
              {failureMessage}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
