import { ListGroup, ListItem } from "#/components/ui/patterns";
import { Stack, PageHeader } from "#/components/ui/layout";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { Check, Copy, Crown, Link2, LogOut, Mail, Pencil, Plus, Shield, Trash2, UserMinus, UserPlus, Users } from "lucide-react";
import { useAnalytics } from "#/lib/analytics";
import { announce } from "#/lib/announce";
import { requireActiveHousehold, listHouseholdMembers } from "#/lib/api";
import { listMyHouseholds, renameHousehold, deleteHousehold, createHousehold } from "#/lib/api";
import { listInvites, createInvite, revokeInvite } from "#/lib/api";
import { removeMember, setMemberRole, leaveHousehold, setHouseholdMemberAutoimport, backfillAutoimportRecipes } from "#/lib/api";
import { errorMessage, getHouseholdAccount } from "#/lib/api";
import { ExistingGroupPlaceholder } from "#/components/households/ExistingGroupPlaceholder";
import { HandleField } from "#/components/households/HandleField";
import { HouseholdAccountDisclosure } from "#/components/households/HouseholdAccountDisclosure";
import { HouseholdAccountSection } from "#/components/households/HouseholdAccountSection";
import { useHandlePick } from "#/components/households/use-handle-pick";
import { useHouseholdRefusals } from "#/components/households/use-household-refusals";
import { ConfirmDialog } from "#/components/ConfirmDialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter, DialogClose, DialogTrigger } from "#/components/ui/dialog.tsx";
import { Field, FieldGroup, FieldLabel } from "#/components/ui/field";
import { Input } from "#/components/ui/input";
import { RadioCard, RadioGroup } from "#/components/ui/radio-group";
import { Select } from "#/components/ui/select";
import { Separator } from "#/components/ui/separator";
import { Spinner } from "#/components/ui/spinner";
import { Switch } from "#/components/ui/switch";
import { householdFormPath, readHouseholdFormSearch } from "#/lib/household-form-search";
import { HOUSEHOLD_NAME_MAX } from "#/lib/household-name";
import { seo } from "#/lib/seo";
import type { HouseholdActionResult, Role } from "#/lib/api";
import type { HouseholdMemberView } from "#/lib/api";
import type { InviteSummary } from "#/lib/api";
import type { FormEvent } from "react";
import { refreshSession } from "#/lib/auth-client";

/** Focus an element via a ref when it becomes `active` — the accessible
 * equivalent of the `autoFocus` prop for fields that appear on an intentional
 * user action (opening an inline editor or a dialog), without tripping
 * `jsx-a11y/no-autofocus`. Pass the flag that gates the field's appearance so
 * focus lands each time it opens. */
function useAutoFocus<T extends HTMLElement>(active: boolean = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (active) ref.current?.focus();
  }, [active]);
  return ref;
}

const SECTION_TITLE = "text-section-title flex items-center gap-2 rounded-sm focus-control";

/** After a row is taken off a list, along with the button that had focus: go to the list's heading, and say what happened. */
function focusSection(heading: RefObject<HTMLElement | null>, news: string) {
  heading.current?.focus();
  announce(news);
}

/** Household management surface (§7/§10). The loader runs the §8 stale-active
 * guard (`requireActiveHousehold`) so this never renders against a dead/exited
 * household; owner-only data + controls are gated on the caller's server-derived
 * role — the client never decides authorization. */
export const Route = createFileRoute("/settings/household")({
  validateSearch: readHouseholdFormSearch,
  loader: async () => {
    const active = await requireActiveHousehold();
    const [members, mine, account] = await Promise.all([listHouseholdMembers(active.householdId), listMyHouseholds(), getHouseholdAccount(active.householdId)]);
    const summary = mine.find((h) => h.id === active.householdId);
    const myRole: Role = summary?.role ?? "member";
    const invites = myRole === "owner" ? await listInvites(active.householdId) : [];
    return { householdId: active.householdId, name: active.name, myRole, members, account, invites, householdCount: mine.length };
  },
  head: ({ loaderData }) => ({ meta: seo({ title: loaderData ? `${loaderData.name} · Buttery` : "Household · Buttery", description: "Manage your household." }) }),
  component: HouseholdPage,
});

function HouseholdPage() {
  const data = Route.useLoaderData();
  const { create, handle } = Route.useSearch();
  const isOwner = data.myRole === "owner";
  return (
    <Stack className="rise-in">
      {/* Keyed: creating another household swaps this page's household in place. */}
      <HouseholdHeader key={data.householdId} householdId={data.householdId} name={data.name} isOwner={isOwner} />

      <HouseholdAccountSection
        key={`account-${data.householdId}`}
        householdId={data.householdId}
        name={data.name}
        account={data.account}
        isOwner={isOwner}
        initialHandle={create === undefined ? handle : undefined}
      />

      <MembersSection householdId={data.householdId} members={data.members} isOwner={isOwner} />

      {isOwner ? <InvitesSection householdId={data.householdId} invites={data.invites} /> : null}

      <Separator />

      <CreateAnotherSection currentName={data.name} initialName={create} initialHandle={handle} />

      <DangerZone householdId={data.householdId} isOwner={isOwner} memberCount={data.members.length} />
    </Stack>
  );
}

// --- Header + rename ------------------------------------------------------

function HouseholdHeader({ householdId, name, isOwner }: { householdId: string; name: string; isOwner: boolean }) {
  const router = useRouter();
  const { posthog } = useAnalytics();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { accepted, reauthDialog } = useHouseholdRefusals(setError);
  const focusRef = useAutoFocus<HTMLInputElement>(editing);
  // The Rename button is not on the page while its form is, so it takes focus back as it returns.
  const wasEditing = useRef(false);

  function stopEditing() {
    wasEditing.current = true;
    setEditing(false);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) {
      setError("Give your household a name.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      if (!accepted(await renameHousehold({ householdId, name: value.trim() }))) return;
      posthog.capture("household_renamed", { household_id: householdId });
      stopEditing();
      await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (editing) {
    return (
      <form onSubmit={onSave} className="flex flex-col gap-2">
        <h1 className="sr-only">{name}</h1>
        <FieldGroup>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="rename-household">Household name</FieldLabel>
            <Input
              ref={focusRef}
              id="rename-household"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              maxLength={HOUSEHOLD_NAME_MAX}
              aria-required="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "rename-household-error" : undefined}
            />
          </Field>
        </FieldGroup>
        <div className="flex gap-2">
          <Button type="submit" size="sm" pending={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" aria-hidden="true" />}
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setValue(name);
              stopEditing();
              setError(null);
            }}
          >
            Cancel
          </Button>
        </div>
        {error ? (
          <p id="rename-household-error" role="alert" className="m-0 text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        {reauthDialog}
      </form>
    );
  }

  return (
    <PageHeader
      title={name}
      eyebrow={
        <Badge variant="secondary" className="mb-2">
          Household
        </Badge>
      }
      actions={
        isOwner ? (
          <Button
            ref={(el: HTMLElement | null) => {
              if (!el || !wasEditing.current) return;
              wasEditing.current = false;
              el.focus();
            }}
            variant="outline"
            size="sm"
            onClick={() => setEditing(true)}
          >
            <Pencil data-icon="inline-start" aria-hidden="true" />
            Rename
          </Button>
        ) : null
      }
    />
  );
}

// --- Members --------------------------------------------------------------

function MembersSection({ householdId, members, isOwner }: { householdId: string; members: HouseholdMemberView[]; isOwner: boolean }) {
  const headingRef = useRef<HTMLDivElement>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle ref={headingRef} tabIndex={-1} role="heading" aria-level={2} className={SECTION_TITLE}>
          <Users aria-hidden="true" className="size-5" />
          Members ({members.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {members.map((m) => (
          <MemberRow key={m.did} householdId={householdId} member={m} isOwner={isOwner} headingRef={headingRef} />
        ))}
      </CardContent>
    </Card>
  );
}

function MemberRow({
  householdId,
  member,
  isOwner,
  headingRef,
}: {
  householdId: string;
  member: HouseholdMemberView;
  isOwner: boolean;
  /** Where focus goes when this row does. */
  headingRef: RefObject<HTMLElement | null>;
}) {
  const nameId = useId();
  const router = useRouter();
  const { posthog } = useAnalytics();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [autoimportPending, setAutoimportPending] = useState(false);
  const [backfillPending, setBackfillPending] = useState(false);
  const [autoimportEnabled, setAutoimportEnabled] = useState(member.autoimportMyRecipes);

  const { accepted, reauthDialog } = useHouseholdRefusals(setError);

  async function run(action: () => Promise<HouseholdActionResult>): Promise<boolean> {
    setError(null);
    setPending(true);
    try {
      if (!accepted(await action())) return false;
      await router.invalidate();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setPending(false);
    }
  }

  const label = member.handle ? `@${member.handle}` : member.did;

  async function onRemove() {
    // On success the member row unmounts after invalidate; on error `run`
    // surfaces it inline below, so close the dialog either way.
    const removed = await run(() => removeMember({ householdId, did: member.did }));
    if (removed) posthog.capture("household_member_removed", { household_id: householdId });
    setRemoveOpen(false);
    if (removed) focusSection(headingRef, `Removed ${label}.`);
  }

  async function onAutoimportChange(enabled: boolean) {
    setError(null);
    setAutoimportPending(true);
    // Optimistically flip the local switch so the gesture feels instant; a
    // failed request rolls it back on the next render after invalidate.
    setAutoimportEnabled(enabled);
    try {
      await setHouseholdMemberAutoimport({ householdId, did: member.did, enabled });
      posthog.capture("household_autoimport_toggled", { household_id: householdId, enabled });
      await router.invalidate();
    } catch (err) {
      setAutoimportEnabled(member.autoimportMyRecipes);
      setError(errorMessage(err));
    } finally {
      setAutoimportPending(false);
    }
  }

  async function onBackfill() {
    setError(null);
    setBackfillPending(true);
    try {
      const result = await backfillAutoimportRecipes({ householdId, did: member.did });
      posthog.capture("household_autoimport_backfilled", { household_id: householdId, added: result.added });
      await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBackfillPending(false);
    }
  }

  // Owner controls apply to OTHER members only; self-management is "Leave" in the
  // danger zone. The last-owner invariant is enforced server-side (LastOwnerError
  // → friendly message surfaced here) — we don't try to predict it in the client.
  const showControls = isOwner && !member.isSelf;
  // A member may change their own autoimport setting; an owner may change anyone's.
  const canEditAutoimport = member.isSelf || isOwner;

  return (
    <div className="flex flex-col gap-2 border-b border-border/60 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {member.role === "owner" ? <Crown aria-hidden="true" className="size-4 shrink-0 text-primary" /> : null}
          <span id={nameId} className="truncate text-sm font-semibold text-foreground" title={member.did}>
            {label}
          </span>
          {member.isSelf ? (
            <Badge variant="outline" size="xs">
              you
            </Badge>
          ) : null}
          <Badge variant={member.role === "owner" ? "secondary" : "outline"} size="xs">
            {member.role}
          </Badge>
        </div>
        {showControls ? (
          <div className="flex flex-wrap gap-1.5">
            {member.role === "member" ? (
              <Button
                size="xs"
                variant="outline"
                aria-describedby={nameId}
                pending={pending}
                onClick={() => run(() => setMemberRole({ householdId, did: member.did, role: "owner" }))}
              >
                <Shield aria-hidden="true" />
                Make owner
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                aria-describedby={nameId}
                pending={pending}
                onClick={() => run(() => setMemberRole({ householdId, did: member.did, role: "member" }))}
              >
                Make member
              </Button>
            )}
            <Button size="xs" variant="ghost" aria-describedby={nameId} disabled={pending} onClick={() => setRemoveOpen(true)}>
              <UserMinus aria-hidden="true" />
              Remove
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-6 min-w-0 items-center gap-2 text-sm text-muted-foreground touch:min-h-(--control-h-touch)">
          <Switch
            size="sm"
            checked={autoimportEnabled}
            disabled={!canEditAutoimport || autoimportPending}
            onChange={(e) => onAutoimportChange(e.target.checked)}
            aria-label={`Auto-import public recipes for ${label}`}
          />
          <span className="truncate">Auto-import public recipes</span>
        </label>
        {canEditAutoimport ? (
          <Button size="xs" variant="outline" aria-describedby={nameId} pending={backfillPending} disabled={autoimportPending} onClick={onBackfill}>
            {backfillPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" aria-hidden="true" />}
            Add all recipes
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="m-0 text-sm font-semibold text-destructive">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Remove this member?"
        description={
          <>
            <strong className="text-foreground">{label}</strong> loses access to this household's shared data. You can invite them back later.
          </>
        }
        confirmLabel="Remove"
        destructive
        pending={pending}
        onConfirm={onRemove}
      />
      {reauthDialog}
    </div>
  );
}

// --- Invites (owners) -----------------------------------------------------

function InvitesSection({ householdId, invites }: { householdId: string; invites: InviteSummary[] }) {
  const headingRef = useRef<HTMLDivElement>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle ref={headingRef} tabIndex={-1} role="heading" aria-level={2} className={SECTION_TITLE}>
          <Mail aria-hidden="true" className="size-5" />
          Invites
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <CreateInviteForm householdId={householdId} invites={invites} />
        <Separator />
        {invites.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">No pending invites.</p>
        ) : (
          <ListGroup>
            {invites.map((invite) => (
              <InviteRow key={invite.id} invite={invite} headingRef={headingRef} />
            ))}
          </ListGroup>
        )}
      </CardContent>
    </Card>
  );
}

function CreateInviteForm({ householdId, invites }: { householdId: string; invites: InviteSummary[] }) {
  const router = useRouter();
  const { posthog } = useAnalytics();
  const [mode, setMode] = useState<"bound" | "open">("bound");
  const [role, setRole] = useState<Role>("member");
  const [handle, setHandle] = useState("");
  const [maxUses, setMaxUses] = useState(5);
  const [expiryDays, setExpiryDays] = useState(7);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The freshly-minted invite: the raw token in `link` is shown ONCE. Keyed by
  // `id` so we can drop the box the moment that invite leaves the list (e.g. it
  // was revoked) rather than dangling a dead link.
  const [created, setCreated] = useState<{ id: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const handleRef = useRef<HTMLInputElement>(null);

  // Only show the just-minted link while its invite still exists in the
  // (loader-refreshed) list — revoking it drops the box on the next render.
  // Derived, not an effect, to avoid cascading setState.
  const activeCreated = created && invites.some((i) => i.id === created.id) ? created : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    setCopied(false);
    if (mode === "bound" && !handle.trim()) {
      setError("Enter the handle to invite.");
      handleRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000).toISOString();
      const result = await createInvite(mode === "bound" ? { householdId, role, boundHandle: handle.trim(), expiresAt } : { householdId, role, maxUses, expiresAt });
      setCreated({ id: result.id, link: result.link });
      announce("The invite link is ready to copy.");
      posthog.capture("household_invite_created", { household_id: householdId, invite_type: mode, invite_role: role });
      if (mode === "bound") setHandle("");
      await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function onCopy() {
    if (!activeCreated) return;
    try {
      await navigator.clipboard.writeText(activeCreated.link);
      setCopied(true);
      announce("Copied the invite link.");
    } catch {
      setCopied(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-2 text-sm font-semibold text-foreground">New invite</legend>
        <RadioGroup orientation="horizontal" aria-label="Invite type">
          <RadioCard
            size="sm"
            name="invite-mode"
            value="bound"
            checked={mode === "bound"}
            onChange={() => setMode("bound")}
            title="Invite a handle"
            description="Locked to one person"
            className="flex-1"
          />
          <RadioCard
            size="sm"
            name="invite-mode"
            value="open"
            checked={mode === "open"}
            onChange={() => setMode("open")}
            title="Shareable link"
            description="Anyone with the link"
            className="flex-1"
          />
        </RadioGroup>
      </fieldset>

      {/* Everything on one line: mode-specific field(s) + role + submit, bottom-aligned. */}
      <div className="flex flex-wrap items-end gap-3">
        {mode === "bound" ? (
          <FieldGroup className="w-64 max-w-full">
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="invite-handle">Handle to invite</FieldLabel>
              <Input
                ref={handleRef}
                id="invite-handle"
                aria-required="true"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "invite-error" : undefined}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="alice.bsky.social"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </Field>
          </FieldGroup>
        ) : (
          <>
            <FieldGroup className="w-24">
              <Field>
                <FieldLabel htmlFor="invite-max-uses">Max uses</FieldLabel>
                <Input id="invite-max-uses" type="number" min={1} max={100} value={maxUses} onChange={(e) => setMaxUses(Math.max(1, Number(e.target.value) || 1))} />
              </Field>
            </FieldGroup>
            <FieldGroup className="w-28">
              <Field>
                <FieldLabel htmlFor="invite-expiry">Expires (days)</FieldLabel>
                <Input id="invite-expiry" type="number" min={1} max={365} value={expiryDays} onChange={(e) => setExpiryDays(Math.max(1, Number(e.target.value) || 1))} />
              </Field>
            </FieldGroup>
          </>
        )}
        <FieldGroup className="w-32">
          <Field>
            <FieldLabel htmlFor="invite-role">Role</FieldLabel>
            <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value === "owner" ? "owner" : "member")}>
              <option value="member">Member</option>
              <option value="owner">Owner</option>
            </Select>
          </Field>
        </FieldGroup>
        <Button type="submit" variant="secondary" pending={pending}>
          {pending ? <Spinner data-icon="inline-start" /> : <UserPlus data-icon="inline-start" aria-hidden="true" />}
          Create invite
        </Button>
      </div>

      {error ? (
        <p id="invite-error" role="alert" className="m-0 text-sm font-semibold text-destructive">
          {error}
        </p>
      ) : null}

      {activeCreated ? (
        <div className="flex flex-col gap-2 rounded-lg border-2 border-border bg-muted/40 p-3">
          <p className="m-0 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Link2 aria-hidden="true" className="size-4" />
            Invite link
          </p>
          <div className="flex items-center gap-2">
            <Input readOnly aria-label="Invite link" value={activeCreated.link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" size="sm" variant="outline" onClick={onCopy}>
              {copied ? <Check data-icon="inline-start" aria-hidden="true" /> : <Copy data-icon="inline-start" aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="m-0 text-xs text-muted-foreground">Share this link with the person you're inviting. It's the only time it's shown.</p>
        </div>
      ) : null}
    </form>
  );
}

function InviteRow({ invite, headingRef }: { invite: InviteSummary; headingRef: RefObject<HTMLElement | null> }) {
  const detailsId = useId();
  const router = useRouter();
  const { posthog } = useAnalytics();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);

  async function onRevoke() {
    setError(null);
    setPending(true);
    try {
      await revokeInvite(invite.id);
      posthog.capture("household_invite_revoked", { invite_type: invite.boundToDid ? "bound" : "open", invite_role: invite.role });
      await router.invalidate();
      focusSection(headingRef, "Invite revoked.");
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
      setRevokeOpen(false);
    }
  }

  return (
    <ListItem
      title={
        <div id={detailsId} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <Badge variant={invite.boundToDid ? "outline" : "secondary"} size="xs">
            {invite.boundToDid ? "handle" : "link"}
          </Badge>
          <Badge variant={invite.role === "owner" ? "secondary" : "outline"} size="xs">
            {invite.role}
          </Badge>
          <span className="text-muted-foreground">
            {invite.uses}/{invite.maxUses} used
          </span>
          {invite.expiresAt ? <span className="text-muted-foreground">· expires {invite.expiresAt.slice(0, 10)}</span> : null}
        </div>
      }
      actions={
        <Button size="xs" variant="ghost" aria-describedby={detailsId} disabled={pending} onClick={() => setRevokeOpen(true)}>
          {pending ? <Spinner data-icon="inline-start" /> : <Trash2 aria-hidden="true" />}
          Revoke
        </Button>
      }
      description={
        <>
          {" "}
          {error ? (
            <p role="alert" className="m-0 text-sm font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <ConfirmDialog
            open={revokeOpen}
            onOpenChange={setRevokeOpen}
            title="Revoke this invite?"
            description={
              invite.boundToDid
                ? "The invited person won't be able to use it. You can create a new invite anytime."
                : "The shared link stops working immediately, even if you've already sent it. You can create a new one anytime."
            }
            confirmLabel="Revoke"
            destructive
            pending={pending}
            onConfirm={onRevoke}
          />
        </>
      }
    />
  );
}

// --- Create another (item 11 — deliberately low-emphasis) -----------------

/**
 * Creating a second household is intentionally de-emphasized (§5 guardrail 4):
 * the section is muted body copy with a plain text LINK — no button, no visible
 * form. The link opens a modal that carries the friction copy AND the name input,
 * so the whole flow (nudge → name → confirm) lives behind one deliberate click.
 */
function CreateAnotherSection({ currentName, initialName, initialHandle }: { currentName: string; initialName?: string; initialHandle?: string }) {
  const navigate = useNavigate();
  const router = useRouter();
  const [open, setOpen] = useState(initialName !== undefined);
  const [name, setName] = useState(initialName ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = useHandlePick({ name, initial: initialName === undefined ? undefined : initialHandle });
  const { accepted, reauthDialog } = useHouseholdRefusals(setError, householdFormPath("/settings/household", { create: name.trim(), handle: pick.label }));
  const focusRef = useAutoFocus<HTMLInputElement>(open);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the new household a name.");
      focusRef.current?.focus();
      return;
    }
    setError(null);
    setPending(true);
    try {
      const handle = await pick.confirm();
      const result = handle && (await createHousehold({ name: name.trim(), handle }));
      if (!result || !accepted(result)) {
        if (result && result.status === "handle_taken") pick.refused(handle);
        setPending(false);
        return;
      }
      // Every one of these changes `session.active_household_id` server-side, and
      // better-auth's client store only refetches after its own endpoints — so
      // without this the offline cache partition keeps pointing at the previous
      // household until some later window focus, filing the new household's rows
      // under the old one's buster (offline plan §2.4, §2.7).
      await refreshSession();
      onOpenChange(false);
      // createHousehold sets the new one active server-side; land in it.
      await navigate({ to: "/settings/household" });
      await router.invalidate();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  // Reset transient state whenever the modal closes so a reopened dialog is clean.
  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setName("");
      pick.reset();
      setError(null);
      setPending(false);
    }
  }

  return (
    // Not closable while pending, as Cancel says: the household would still be made.
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : onOpenChange(next))}>
      <section className="flex flex-col gap-1">
        <p className="m-0 text-sm text-muted-foreground">
          Most people only need one household. If you really need a separate space,{" "}
          <DialogTrigger className="font-semibold text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground">create another</DialogTrigger>.
        </p>
      </section>

      <DialogContent>
        <DialogTitle>Create another household?</DialogTitle>
        <DialogDescription>
          You&rsquo;re already in <strong className="text-foreground">{currentName}</strong>. Only create a second household if you want a completely separate recipe box, meal
          plan, and shopping list.
        </DialogDescription>
        <form onSubmit={onSubmit} className="mt-1 flex flex-col gap-3">
          <FieldGroup>
            <Field data-invalid={error && !name.trim() ? true : undefined}>
              <FieldLabel htmlFor="new-household-name">New household name</FieldLabel>
              <Input
                ref={focusRef}
                id="new-household-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="The lake house"
                maxLength={HOUSEHOLD_NAME_MAX}
                aria-required="true"
                aria-invalid={error && !name.trim() ? true : undefined}
                aria-describedby={error ? "new-household-error" : undefined}
              />
            </Field>
            <HandleField pick={pick} />
          </FieldGroup>
          <HouseholdAccountDisclosure id="new-household-account-disclosure" />
          <div className="h-px shrink-0 bg-border/60" />
          <ExistingGroupPlaceholder />
          {error ? (
            <p id="new-household-error" role="alert" className="m-0 text-sm font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="mt-1">
            <DialogClose render={<Button type="button" variant="ghost" disabled={pending} />}>Cancel</DialogClose>
            <Button type="submit" variant="outline" aria-describedby="new-household-account-disclosure" pending={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" aria-hidden="true" />}
              {pending ? "Creating…" : "Create another"}
            </Button>
          </DialogFooter>
        </form>
        {reauthDialog}
      </DialogContent>
    </Dialog>
  );
}

// --- Danger zone ----------------------------------------------------------

function DangerZone({ householdId, isOwner, memberCount }: { householdId: string; isOwner: boolean; memberCount: number }) {
  const navigate = useNavigate();
  const { posthog } = useAnalytics();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { accepted, reauthDialog } = useHouseholdRefusals(setError);

  async function onLeave() {
    setError(null);
    setPending(true);
    try {
      if (!accepted(await leaveHousehold(householdId))) {
        setLeaveOpen(false);
        setPending(false);
        return;
      }
      // The server just cleared `active_household_id`; without a refresh the
      // client store keeps naming a household this person no longer belongs to,
      // and the cache partition — readable offline — follows the stale answer.
      // The refreshed session is what lets `useCachePartition` notice the
      // handover and wipe before the next screen paints.
      await refreshSession();
      posthog.capture("household_left", { household_id: householdId });
      setLeaveOpen(false);
      await navigate({ to: "/onboarding" });
    } catch (err) {
      setError(errorMessage(err));
      setLeaveOpen(false);
      setPending(false);
    }
  }

  async function onDelete() {
    setError(null);
    setPending(true);
    try {
      await deleteHousehold(householdId);
      // Same as leaving: the household no longer exists server-side, so the
      // session refresh is what evicts it from the client store and lets the
      // partition wipe fire now rather than at some later window focus.
      await refreshSession();
      posthog.capture("household_deleted", { household_id: householdId, member_count: memberCount });
      setDeleteOpen(false);
      await navigate({ to: "/onboarding" });
    } catch (err) {
      setError(errorMessage(err));
      setDeleteOpen(false);
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border-2 border-destructive/30 p-4">
      <h2 className="m-0 text-sm font-semibold text-destructive">Danger zone</h2>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setLeaveOpen(true)}>
          <LogOut data-icon="inline-start" aria-hidden="true" />
          Leave household
        </Button>
        {isOwner ? (
          <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            <Trash2 data-icon="inline-start" aria-hidden="true" />
            Delete household
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="m-0 text-sm font-semibold text-destructive">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        title="Leave this household?"
        description="You'll lose access to its shared data until someone invites you back. If you're the last owner, promote someone else first."
        confirmLabel="Leave"
        destructive
        pending={pending}
        onConfirm={onLeave}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this household?"
        description={`This deletes the household for all ${memberCount} ${memberCount === 1 ? "member" : "members"} and cancels pending invites. Public recipes on your Atmosphere account stay untouched; your meal plans, shopping list, and household setup in Buttery will be removed.`}
        confirmLabel="Delete household"
        destructive
        pending={pending}
        onConfirm={onDelete}
      />
      {reauthDialog}
    </section>
  );
}
