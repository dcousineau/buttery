import { ExternalLink } from "lucide-react";

/** External explainer for Atmosphere Groups, linked wherever households introduce groups. */
const ATMOSPHERE_GROUPS_URL = "https://atmospheregroups.org/";

export function AtmosphereGroupsLink({ children = "What’s an Atmosphere Group?" }: { children?: string }) {
  return (
    <a
      href={ATMOSPHERE_GROUPS_URL}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-6 items-center gap-1 font-semibold text-foreground underline underline-offset-4 hover:text-primary [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {children}
      <ExternalLink aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
