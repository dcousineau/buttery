import { ExternalLink } from "lucide-react";

/** The network's own explainer. Link here wherever a public page has to say what the account is. */
const ATMOSPHERE_ACCOUNT_URL = "https://atmosphereaccount.com/";

export function AtmosphereAccountLink({ children = "What’s an Atmosphere account?" }: { children?: string }) {
  return (
    <a
      href={ATMOSPHERE_ACCOUNT_URL}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-6 items-center gap-1 font-semibold text-primary underline underline-offset-4 [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {children}
      <ExternalLink aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
