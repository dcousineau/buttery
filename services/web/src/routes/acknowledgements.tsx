import { createFileRoute } from "@tanstack/react-router";
import { LegalLink, LegalPage } from "../components/LegalPage";
import { seo } from "../lib/seo";

export const Route = createFileRoute("/acknowledgements")({
  head: () => ({
    meta: seo({
      title: "Acknowledgements · Buttery",
      description: "Open datasets, third-party assets, and open-source software behind Buttery.",
    }),
  }),
  component: AcknowledgementsPage,
});

/**
 * The acknowledgements surface (plan §11b) — an ungated, content-only page that
 * credits third-party content and the open source Buttery builds on. AIL-4:
 * LLM-drafted, human-reviewed.
 */
function AcknowledgementsPage() {
  return (
    <LegalPage eyebrow="Acknowledgements" title="Acknowledgements" ail={4}>
      <p>Buttery is built on open datasets, public-domain assets, and open-source software. Thank you to the people and communities who maintain them.</p>

      <h2>Data and assets</h2>
      <ul>
        <li>
          <strong>Timer alarm sound</strong> — &ldquo;Electronic alarm (buzzer) #2&rdquo; from{" "}
          <LegalLink href="https://bigsoundbank.com/detail-0089-electronic-alarm-buzzer-2.html">BigSoundBank</LegalLink>, released under{" "}
          <LegalLink href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0 (public domain)</LegalLink>.
        </li>
        <li>
          <strong>Food lexicon</strong> — Buttery&rsquo;s ingredient parser and shopping list are powered by a lexicon compiled from the{" "}
          <LegalLink href="https://world.openfoodfacts.org/">Open Food Facts</LegalLink> ingredients taxonomy, published under the{" "}
          <LegalLink href="https://opendatacommons.org/licenses/odbl/1-0/">Open Database License (ODbL) 1.0</LegalLink>. Our compiled lexicon (food IDs, English names, hierarchy,
          and store aisle mappings) is distributed as a derived database under the ODbL 1.0 alongside a notice recording the exact upstream commit.
        </li>
      </ul>

      <h2>Open-source software</h2>
      <ul>
        <li>
          <strong>
            <LegalLink href="https://atproto.com/">atproto</LegalLink>
          </strong>{" "}
          — AT Protocol and Bluesky&rsquo;s reference implementation. MIT, © 2022–2026 Bluesky Social PBC and Contributors.
        </li>
        <li>
          <strong>
            <LegalLink href="https://nodejs.org">Node.js</LegalLink>
          </strong>{" "}
          — MIT, © Node.js contributors and the OpenJS Foundation.
        </li>
        <li>
          <strong>
            <LegalLink href="https://www.postgresql.org">PostgreSQL</LegalLink>
          </strong>{" "}
          — PostgreSQL License, © 1996–2026 The PostgreSQL Global Development Group.
        </li>
        <li>
          <strong>
            <LegalLink href="https://redis.io">Redis</LegalLink>
          </strong>{" "}
          — RSALv2 / SSPLv1 / AGPLv3, © Redis Ltd.
        </li>
        <li>
          <strong>
            <LegalLink href="https://react.dev">React</LegalLink>
          </strong>{" "}
          — MIT, © Meta Platforms, Inc. and affiliates.
        </li>
        <li>
          <strong>
            <LegalLink href="https://tanstack.com/">TanStack</LegalLink>
          </strong>{" "}
          — Router, Start, and Query. MIT, © 2021–present Tanner Linsley and contributors.
        </li>
      </ul>

      <p>
        Spot an error or a missing credit? <LegalLink href="https://github.com/dcousineau/buttery/issues">Open an issue on GitHub</LegalLink>.
      </p>
    </LegalPage>
  );
}
