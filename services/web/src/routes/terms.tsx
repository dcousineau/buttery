import { createFileRoute } from "@tanstack/react-router";
import { LegalLink, LegalPage } from "../components/LegalPage";
import { seo } from "../lib/seo";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: seo({
      title: "Terms of Service · Buttery",
      description: "An informal terms of service for Buttery during its development period.",
    }),
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <LegalPage eyebrow="Legal" title="Terms of Service" updated="July 26, 2026" ail={4}>
      <p>
        Buttery is an open-source, experimental project provided <strong>&ldquo;as is&rdquo;</strong> without warranties of any kind. It is an early preview rather than a
        commercial service. Do not rely on Buttery if you require guaranteed uptime, formal service-level agreements, or regulatory compliance.
      </p>

      <h2>What Buttery does</h2>
      <p>
        Buttery lets you save, organize, plan, and share cooking recipes. You sign in with your{" "}
        <LegalLink href="https://atmosphereaccount.com/">Atmosphere (AT Protocol) account</LegalLink>, and Buttery reads and writes public recipe records to your personal data
        server (PDS) on your behalf. Because the authoritative copy of your public recipes lives in your own PDS, you own those records and can access or move them independently of
        Buttery at any time.
      </p>
      <p>
        Household features — including your shared recipe box, meal plans, shopping lists, and private collections — are stored in <strong>Buttery&rsquo;s database</strong> rather
        than published to the Atmosphere. See the <a href="/privacy">Privacy Policy</a> for details on how that data is handled.
      </p>

      <h2>Your account and content</h2>
      <ul>
        <li>You are responsible for your Atmosphere account, your handle, and the content you create or share through Buttery.</li>
        <li>Buttery does not host Atmosphere accounts. Account creation, recovery, and security are managed by your account host under their terms.</li>
        <li>Do not use Buttery for unlawful activity or to publish content you do not have the right to share.</li>
      </ul>

      <h2>No warranty</h2>
      <p>
        Buttery is provided without express or implied warranties of any kind. There is no guarantee that the service will be uninterrupted, error-free, or that data stored on
        Buttery&rsquo;s servers will be preserved indefinitely. To the fullest extent permitted by law, Buttery&rsquo;s maintainers are not liable for any damages or data loss
        arising from your use of the service.
      </p>

      <h2>Hosting and applicable law</h2>
      <p>
        Buttery&rsquo;s servers are hosted in the United States and are subject to United States federal and state law. By using the service, you acknowledge that your data is
        processed in the United States.
      </p>

      <h2>Changes</h2>
      <p>These terms may be updated as the project matures. Continued use of Buttery after an update constitutes acceptance of the revised terms.</p>
    </LegalPage>
  );
}
