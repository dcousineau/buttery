import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Household settings live at `/settings/household`. This keeps old links working,
 * and sign-ins that were sent out with this path to return to: their half-made
 * form is in the search params, so those go along.
 */
export const Route = createFileRoute("/households/")({
  beforeLoad: ({ location }) => {
    throw redirect({ to: "/settings/household", search: location.search, statusCode: 307 });
  },
});
