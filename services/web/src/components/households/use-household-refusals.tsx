import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { HouseholdActionResult } from "#/lib/api";
import { HOUSEHOLD_NEEDS_RECONNECTING } from "#/lib/household-sync";
import { AtprotoReauthDialog } from "#/components/AtprotoReauthDialog";

/**
 * What a form does when a household change comes back refused (see
 * `HouseholdActionResult`). `accepted` is true for a change that happened;
 * otherwise it has already told the reader why, and the form only stops waiting.
 *
 * Render `reauthDialog` somewhere in the form. `returnTo` is where reconnecting
 * brings them back to; the default is the current page.
 */
export function useHouseholdRefusals(onError: (message: string) => void, returnTo?: string) {
  const router = useRouter();
  const [reauthOpen, setReauthOpen] = useState(false);

  function accepted<T extends object>(result: HouseholdActionResult<T>): result is { status: "ok" } & T {
    if (result.status === "ok") return true;
    if (result.status === "reauth_required") {
      setReauthOpen(true);
    } else if (result.status === "handle_taken") {
      onError("Someone else just took that handle. Pick another one.");
    } else {
      onError(HOUSEHOLD_NEEDS_RECONNECTING);
      // The account section may still be showing it as connected.
      void router.invalidate();
    }
    return false;
  }

  return {
    accepted,
    reauthDialog: (
      <AtprotoReauthDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        returnTo={returnTo}
        description="A household has its own account now, and working with it needs a permission that was added after you last signed in. Reconnect to grant it — you’ll come back here and can try again."
      />
    ),
  };
}
