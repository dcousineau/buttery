import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, LegalLink } from "../components/LegalPage";
import { seo } from "../lib/seo";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: seo({
      title: "Privacy Policy · Buttery",
      description: "An informal privacy policy for Buttery during its development phase.",
    }),
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <LegalPage eyebrow="Legal" title="Privacy Policy" updated="August 9, 2026" ail={4}>
      <p>
        Buttery is an open-source, experimental project provided <strong>&ldquo;as is.&rdquo;</strong> While we take care to protect your information, Buttery is an early preview
        and does not offer formal privacy certifications or regulatory compliance guarantees.
      </p>

      <h2>Where your data lives</h2>
      <p>
        Your data lives in two places. <strong>Public recipes and public collections</strong> are stored on <strong>your own AT Protocol (atproto) account</strong> and personal
        data server (PDS). Buttery caches a copy to run the app, while the authoritative record stays in your PDS under your control.
      </p>
      <p>
        <strong>Household data</strong> — including private recipes, meal plans, shopping lists, and private collections — is stored in <strong>Buttery&rsquo;s database</strong>{" "}
        and is never published to the atproto network.
      </p>

      <h2>What Buttery processes</h2>
      <ul>
        <li>
          <strong>Authentication data</strong> — atproto OAuth session records (your DID, handle, and OAuth tokens) so you stay signed in and Buttery can write records you choose
          to publish.
        </li>
        <li>
          <strong>Public recipe records</strong> — read from and written to your atproto repository, plus indexed in Buttery&rsquo;s database for search and display.
        </li>
        <li>
          <strong>Private household data</strong> — recipes, shopping lists, meal plans, and household memberships stored in Buttery&rsquo;s database.
        </li>
        <li>
          <strong>Operational logs</strong> — standard server and error logs required to keep the service running.
        </li>
        <li>
          <strong>Product analytics</strong> — usage events, feature flags, and error reports handled by PostHog (described below).
        </li>
      </ul>

      <h2>How your data is used</h2>
      <p>Your data is used strictly to run Buttery: signing you in, syncing your household&rsquo;s kitchen tools, and publishing records when you ask. Your data is never sold.</p>

      <h2>Analytics and third-party processors</h2>
      <p>
        Buttery uses <LegalLink href="https://posthog.com/">PostHog</LegalLink> (hosted on PostHog US Cloud) for product analytics, feature flags, error reporting, and the in-app
        bug reporter. PostHog receives page views, interaction events, error traces, and — once signed in — your atproto DID, handle, and display name. Recipe contents, shopping
        lists, and meal plans are not sent to PostHog as analytics events. See PostHog&rsquo;s <LegalLink href="https://posthog.com/privacy">privacy policy</LegalLink> and{" "}
        <LegalLink href="https://posthog.com/docs/privacy">privacy documentation</LegalLink> for details.
      </p>

      <h2>Data requests</h2>
      <p>
        Public records in your atproto repository are under your direct control and can be edited or deleted through Buttery or any compatible atproto client. For private household
        data held in Buttery&rsquo;s database, you can delete items or your household directly in the app, or reach out with data access and deletion requests.
      </p>

      <h2>Hosting and applicable law</h2>
      <p>
        Buttery&rsquo;s servers are hosted in the United States and are subject to United States federal and state law. By using Buttery, you acknowledge that your data is
        processed in the United States.
      </p>

      <h2>Changes</h2>
      <p>This policy may be updated as Buttery evolves. Continued use of the service after an update constitutes acceptance of the current policy.</p>
    </LegalPage>
  );
}
