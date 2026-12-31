import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { LegalLink, LegalPage } from "../components/LegalPage";
import { seo } from "../lib/seo";

/** Where the Buy Me a Coffee page lives — the only place the URL appears. */
const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/dcousineau";

/**
 * Buy Me a Coffee's own button-api image, painted in Buttery's palette: butter
 * `#ffd84d` fill, ink `#2a1e12` text, cream `#fff6e3` in the cup. Butter is byte-identical
 * in light and toasted, so one static image is correct in both themes — which
 * is the whole reason the brand constant is worth spending here.
 *
 * Their supported fonts are poppins, inter, bree, lato and arial. Two of their
 * params are narrower than they sound: `coffee_colour` paints only the liquid in
 * the cup, and `outline_colour` paints one band on the cup's lid — *not* a border
 * around the button, which their API cannot draw at all. The cup's remaining
 * twelve paths are hardcoded `#0d0c22` and are not themeable.
 *
 * They serve it as an SVG whose intrinsic size is 235x50 for this text; the
 * `width` and `height` below match, so the card does not reflow once it loads.
 * Change the `text` param and that size changes with it.
 */
const BUY_ME_A_COFFEE_BUTTON_IMG =
  "https://img.buymeacoffee.com/button-api/?text=Support%20Buttery&slug=dcousineau&button_colour=FFD84D&font_colour=2A1E12&font_family=Inter&outline_colour=2A1E12&coffee_colour=FFF6E3";

export const Route = createFileRoute("/tip-jar")({
  head: () => ({
    meta: seo({
      title: "Tip Jar · Buttery",
      description: "Buttery is free to use. If you find it useful in your kitchen, you can leave a one-time or monthly tip.",
    }),
  }),
  component: TipJarPage,
});

/**
 * The tip-jar surface — an ungated, content-only page that asks for optional,
 * pay-what-you-like support without gating a single feature behind it.
 * Deliberately *not* called "Support" so it is never mistaken for tech support
 * (that lives in the account menu's support dialog). AIL-4: LLM-drafted,
 * human-reviewed.
 */
function TipJarPage() {
  return (
    <LegalPage eyebrow="Pay what you like" title="Tip Jar" ail={4}>
      <p>
        Buttery is free to use, with every feature open to everyone. I build it in my spare time because my partner and I wanted a recipe box we would actually use in our kitchen.
      </p>
      <p>If Buttery has earned a spot on your counter and you want to chip in toward the hosting bill, thank you.</p>

      <h2>What&rsquo;s a fair tip?</h2>
      <p>
        Whatever feels right to you — a one-time coffee, a couple of dollars a month, or the price of a used cookbook. And if the right number for you is zero, please keep using
        the app and cook something good.
      </p>

      <h2>Where it goes</h2>
      <p>Tips cover the monthly costs of running Buttery (servers, database, image storage, and domains) and help support ongoing development.</p>

      <TipJarSlot />

      <h2>Other ways to help</h2>
      <ul>
        <li>Tell a friend who cooks about Buttery.</li>
        <li>
          Report a bug or suggest an improvement on <LegalLink href="https://github.com/dcousineau/buttery">GitHub</LegalLink>.
        </li>
        <li>
          Say hello on Bluesky at <LegalLink href="https://bsky.app/profile/dcousineau.com">@dcousineau.com</LegalLink>.
        </li>
      </ul>
    </LegalPage>
  );
}

/**
 * The button slot — Buy Me a Coffee's own hosted button image rather than one of
 * our `Button`s, so the tip jar looks like the thing it links to. `rel` is
 * `noopener` only: the referrer is deliberately left intact so Buy Me a Coffee
 * can attribute the visit to Buttery.
 */
function TipJarSlot() {
  return (
    <Card size="lg" className="my-2">
      <CardHeader>
        <CardTitle>Buy me a coffee</CardTitle>
        <CardDescription>Processed through Buy Me a Coffee as a one-time or monthly tip in any amount.</CardDescription>
      </CardHeader>
      <CardContent>
        <a href={BUY_ME_A_COFFEE_URL} target="_blank" rel="noopener" className="inline-block rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <img src={BUY_ME_A_COFFEE_BUTTON_IMG} alt="Support Buttery on Buy Me a Coffee" width={235} height={50} className="h-auto w-[235px] max-w-full" />
        </a>
      </CardContent>
    </Card>
  );
}
