import { createFileRoute, redirect } from "@tanstack/react-router";

/** `/settings` opens the default settings page. Temporary (307), so the default can change. */
export const Route = createFileRoute("/settings/")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/household", statusCode: 307 });
  },
});
