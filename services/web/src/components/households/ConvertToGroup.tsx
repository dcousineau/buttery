import { type FormEvent, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { type ConversionPreview, type ConvertedHousehold, convertHousehold, errorMessage } from "#/lib/api";
import { householdFormPath } from "#/lib/household-form-search";
import { Button } from "#/components/ui/button";
import { Spinner } from "#/components/ui/spinner";
import { HandleField } from "./HandleField";
import { HouseholdAccountDisclosure } from "./HouseholdAccountDisclosure";
import { useHandlePick } from "./use-handle-pick";
import { useRefreshConversionNudge } from "./use-conversion-nudge";
import { useHouseholdRefusals } from "./use-household-refusals";

/** For an owner of a household made before groups: give it the account every newer one has. */
export function ConvertToGroup({
  householdId,
  name,
  initialHandle,
  unfinishedHandle,
  preview,
  onConverted,
}: {
  householdId: string;
  name: string;
  initialHandle?: string;
  /** The account an earlier try made. It has its handle for good, so there is none to pick. */
  unfinishedHandle: string | null;
  preview: ConversionPreview;
  onConverted: (converted: ConvertedHousehold) => void;
}) {
  const router = useRouter();
  const refreshNudge = useRefreshConversionNudge();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = useHandlePick({ name, initial: initialHandle, householdId });
  const { accepted, reauthDialog } = useHouseholdRefusals(setError, householdFormPath("/settings/household", { handle: pick.label }));

  /** An error is about the handle that was submitted, not the one they pick next. */
  function edit(value: string) {
    setError(null);
    pick.edit(value);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const handle = unfinishedHandle ? unfinishedHandle.split(".")[0] : await pick.confirm();
      if (!handle) return;
      const result = await convertHousehold({ householdId, handle });
      if (accepted(result)) {
        onConverted(result);
        await Promise.all([router.invalidate(), refreshNudge()]);
      } else if (result.status === "handle_taken") {
        pick.refused(handle);
      }
    } catch (err) {
      setError(errorMessage(err));
      // It may have got as far as making the account.
      void router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <p className="m-0 text-pretty text-muted-foreground">
        Give this household an Atmosphere Group account so your shared recipes live in a household space, accessible outside Buttery too. Your members, meal plan, and grocery list
        stay as they are.
      </p>
      {unfinishedHandle ? (
        <p className="m-0 text-pretty text-muted-foreground">
          Your household account <strong className="break-all text-foreground">@{unfinishedHandle}</strong> is already created. Finish converting to move your recipes into it.
        </p>
      ) : (
        <HandleField pick={{ ...pick, edit }} />
      )}
      <Preview preview={preview} />
      <HouseholdAccountDisclosure id="convert-account-disclosure" />
      <Button type="submit" size="sm" className="self-start" aria-describedby="convert-account-disclosure" pending={pending}>
        {pending ? <Spinner data-icon="inline-start" /> : <ArrowRight data-icon="inline-start" aria-hidden="true" />}
        {pending ? "Converting…" : "Convert to group"}
      </Button>
      {error ? (
        <p role="alert" className="m-0 font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      {reauthDialog}
    </form>
  );
}

function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** What converting will do, so an owner knows before they press the button. */
function Preview({ preview }: { preview: ConversionPreview }) {
  const { recipes, collections, joining, waiting } = preview;
  return (
    <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-pretty text-muted-foreground">
      <li>
        {recipes + collections === 0
          ? "No draft recipes or collections to move yet."
          : `${[recipes ? count(recipes, "recipe", "recipes") : null, collections ? count(collections, "collection", "collections") : null].filter(Boolean).join(" and ")} will move to your household account.`}
      </li>
      {joining.length > 0 ? <li>Added to the group right away: {joining.join(", ")}.</li> : null}
      {waiting.length > 0 ? <li>Can join here after signing in again: {waiting.join(", ")}.</li> : null}
    </ul>
  );
}
