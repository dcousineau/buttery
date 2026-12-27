import { type FormEvent, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { type ConvertedHousehold, convertHousehold, errorMessage } from "#/lib/api";
import { householdFormPath } from "#/lib/household-form-search";
import { Button } from "#/components/ui/button";
import { Spinner } from "#/components/ui/spinner";
import { HandleField } from "./HandleField";
import { HouseholdAccountDisclosure } from "./HouseholdAccountDisclosure";
import { useHandlePick } from "./use-handle-pick";
import { useHouseholdRefusals } from "./use-household-refusals";

/** For an owner of a household made before groups: give it the account every newer one has. */
export function ConvertToGroup({
  householdId,
  name,
  initialHandle,
  unfinishedHandle,
  onConverted,
}: {
  householdId: string;
  name: string;
  initialHandle?: string;
  /** The account an earlier try made. It has its handle for good, so there is none to pick. */
  unfinishedHandle: string | null;
  onConverted: (converted: ConvertedHousehold) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = useHandlePick({ name, initial: initialHandle, householdId });
  const { accepted, reauthDialog } = useHouseholdRefusals(setError, householdFormPath("/households", { handle: pick.label }));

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
        await router.invalidate();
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
        This household was made before Buttery used Groups, so its recipes are drafts that only Buttery holds. Convert it to give it an account of its own and make them household
        recipes. Your members, meal plan and grocery list stay as they are.
      </p>
      {unfinishedHandle ? (
        <p className="m-0 text-pretty text-muted-foreground">
          An earlier try already made the account <strong className="break-all text-foreground">@{unfinishedHandle}</strong>. Converting now finishes the job.
        </p>
      ) : (
        <HandleField pick={{ ...pick, edit }} />
      )}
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
