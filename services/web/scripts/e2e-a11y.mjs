/* global console, document, window, getComputedStyle, MutationObserver, NodeFilter */
// Accessibility of every screen the household groups change touched: axe-core on each
// one, light and dark, at three widths; then what axe cannot see — the keyboard, focus,
// dialogs, what is announced, target sizes, reflow and motion. LOCAL STACK ONLY.
//
//   E2E_OWNER=pastry E2E_MEMBER=saucier node services/web/scripts/e2e-a11y.mjs [--shots=<dir>] [--only=<part>,<part>]
//
// `--only` takes the names of the parts in the run at the end of this file.
//
// The two accounts must belong to no household when it starts, because onboarding is one of
// the screens. It deletes the households it makes; their groups stay on the local host.
import {
  APP,
  CHEF,
  SOUS,
  askHost,
  axe,
  browser,
  check,
  db,
  householdNamed,
  invite,
  makeHousehold,
  one,
  passPds,
  recordsIn,
  run,
  section,
  shot,
  spaceOf,
  title,
  until,
} from "./e2e-household-lib.mjs";
import { HH, SOUP, membersOnHost, open as openOld, seed, stamp, unseed } from "./e2e-old-household.mjs";

const only = process.argv
  .find((a) => a.startsWith("--only="))
  ?.slice("--only=".length)
  .split(",");
const NAME = `C-${stamp} kitchen`;
const SECOND = `C-${stamp} cabin`;
const OLD = `C-${stamp} old kitchen`;
const TOAST = `C-${stamp} toast`;
const SHELF = `C-${stamp} weeknights`;
const PIE = `c-pie-${stamp}`;
const STEW = `c-stew-${stamp}`;
const TYPEAHEAD = "https://typeahead.waow.tech/**";
const SERVER_FN = "**/_serverFn/**";
const THEMES = ["light", "dark"];
const WIDTHS = [1280, 375, 320];

/**
 * Colour pairs under the WCAG AA ratio that are the brand's own tokens. The project
 * leans to AA and does not enforce ratios, so these are the owner's to decide: they are
 * printed, not failed. Any other pair fails. `<foreground> on <background>`.
 */
const BRAND_PAIRS = new Set([
  "#e2231a on #fff6e3", // `primary` text on `background`, light: 4.35
  "#c21807 on #f6d4c8", // `destructive` text on its own 10% tint, light: 4.42
  "#ff6242 on #642f1b", // the same, dark: 3.6
]);

// --- what axe says ----------------------------------------------------------

const tally = new Map();
const pairs = new Map();
const notes = new Map();
const note = (screen, text) => notes.set(text, (notes.get(text) ?? new Set()).add(screen));

/** The colours behind a contrast finding, which the shared helper leaves out. */
const contrastOf = (page) =>
  page.evaluate(async () => {
    const { violations } = await globalThis.axe.run(document, { runOnly: ["color-contrast"] });
    return violations.flatMap((v) => v.nodes.map((n) => ({ ...n.any[0].data, target: n.target.join(" ") })));
  });

/** The development tools draw on every page and ship on none. */
const hideDevtools = (page) => page.addStyleTag({ content: "#tanstack_devtools, .tsqd-parent-container { display: none !important; }" });

const setTheme = (page, theme) =>
  page.evaluate((to) => {
    document.documentElement.classList.remove("light", "dark");
    document.documentElement.classList.add(to);
    document.documentElement.style.colorScheme = to;
  }, theme);

/** Audit the page as it stands: axe in both themes at every width, then the checks axe has no rule for. */
async function audit(page, screen, { widths = WIDTHS, dialog = false, list = false, allow = [] } = {}) {
  await hideDevtools(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const bad = [];
  const sideways = [];
  const small = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.waitForTimeout(150);
    for (const theme of THEMES) {
      await setTheme(page, theme);
      await page.waitForTimeout(60);
      for (const v of await axe(page)) {
        if (v.id === "color-contrast") {
          for (const c of await contrastOf(page)) {
            const pair = `${c.fgColor} on ${c.bgColor}`;
            pairs.set(pair, { ratio: c.contrastRatio, needs: c.expectedContrastRatio, theme, screens: (pairs.get(pair)?.screens ?? new Set()).add(screen), eg: c.target });
            if (!BRAND_PAIRS.has(pair)) bad.push({ id: v.id, pair, ratio: c.contrastRatio, at: `${width} ${theme}`, node: c.target });
          }
        } else if (allow.includes(v.id)) continue;
        else if (v.impact === "critical" || v.impact === "serious") bad.push({ id: v.id, nodes: v.nodes, at: `${width} ${theme}` });
        else note(screen, `${v.impact} ${v.id}: ${v.nodes.join(" | ")}`);
      }
      if (width === 1280 || width === 375) await shot(page, `${screen.replaceAll(/[^a-z0-9]+/gi, "-")}-${width}-${theme}`);
    }
    const wide = await overflow(page);
    if (wide) sideways.push({ width, ...wide });
    if (width < 768) small.push(...(await smallTargets(page)));
  }
  tally.set(screen, bad.length);
  check(`${screen}: axe has nothing critical or serious`, bad.length === 0, distinct(bad));
  check(`${screen}: no sideways scroll at ${widths.join(", ")}`, sideways.length === 0, sideways);
  check(`${screen}: nothing to press is under 24px, and no button under 44px on a phone`, small.length === 0, distinct(small));
  const outline = await structure(page, dialog || list);
  check(`${screen}: one h1, no skipped heading, landmarks, a title and a language`, outline.length === 0, outline);
  await setTheme(page, "light");
  await page.setViewportSize({ width: 1280, height: 900 });
  // Twice the text size is the same layout as half the width.
  await page.setViewportSize({ width: 640, height: 450 });
  const zoomed = await overflow(page);
  check(`${screen}: usable at 200% zoom`, zoomed === null, zoomed);
  await page.setViewportSize({ width: 1280, height: 900 });
}
const distinct = (found) => [...new Map(found.map((f) => [JSON.stringify({ ...f, at: undefined }), f])).values()].slice(0, 12);

const overflow = (page) =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth > clientWidth) return { scrollWidth, clientWidth };
    // Text cut off by its own box, with no ellipsis to say so.
    for (const el of document.querySelectorAll("main *, [role=dialog] *")) {
      const style = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 1 && style.overflowX === "hidden" && style.textOverflow !== "ellipsis" && el.innerText?.trim()) {
        return { clipped: `${el.tagName} ${el.innerText.slice(0, 60)}` };
      }
    }
    return null;
  });

const smallTargets = (page) =>
  page.evaluate(() => {
    const found = [];
    const root = document.querySelector('[role="dialog"]') ?? document;
    for (const el of root.querySelectorAll('a[href], button, input:not([type="hidden"]):not([type="file"]), select, textarea, [role="option"], [role="button"]')) {
      if (el.closest('[aria-hidden="true"], [inert], [data-base-ui-inert]') || !el.checkVisibility({ opacityProperty: false, visibilityProperty: true })) continue;
      // A control inside its label is pressed by the label; a link in a sentence is let off by WCAG 2.5.8.
      const box = (el.matches("input") && el.closest("label")) || el;
      const { width, height } = box.getBoundingClientRect();
      if (width <= 1 || height <= 1 || getComputedStyle(el).clipPath === "inset(50%)") continue;
      const inSentence =
        getComputedStyle(el).display.startsWith("inline") && el.parentElement.innerText?.trim().length > el.innerText?.trim().length + 3 && el.dataset.slot !== "button";
      if (inSentence) continue;
      const least = el.dataset.slot === "button" || el.matches('input:not([type="checkbox"]):not([type="radio"]), select, textarea, [role="option"]') ? 44 : 24;
      if (Math.min(width, height) < least - 0.5) {
        found.push({
          name: (el.getAttribute("aria-label") ?? el.innerText ?? "").slice(0, 40) || el.id || el.outerHTML.slice(0, 80),
          size: `${Math.round(width)}×${Math.round(height)}`,
          least,
        });
      }
    }
    return found;
  });

const structure = (page, dialog) =>
  page.evaluate((inDialog) => {
    const wrong = [];
    const shown = (el) => el.checkVisibility();
    const levels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")]
      .filter((el) => shown(el) && (inDialog || !el.closest('[aria-hidden="true"]')))
      .map((el) => ({ level: Number(el.getAttribute("aria-level") ?? el.tagName.slice(1)), text: el.innerText }));
    const h1s = levels.filter((h) => h.level === 1);
    if (h1s.length !== 1) wrong.push(`${h1s.length} h1: ${h1s.map((h) => h.text).join(", ")}`);
    for (const [i, h] of levels.entries()) if (i > 0 && h.level > levels[i - 1].level + 1) wrong.push(`h${levels[i - 1].level} to h${h.level} at “${h.text}”`);
    for (const landmark of ["main", "header", "nav, footer"]) if (!document.querySelector(landmark)) wrong.push(`no ${landmark}`);
    if (!document.title.includes("·")) wrong.push(`title: ${document.title}`);
    if (document.documentElement.lang !== "en") wrong.push("no lang");
    // A drawing must be hidden, named, or inside something that names it.
    for (const svg of document.querySelectorAll("svg")) {
      if (!shown(svg) || svg.closest('[aria-hidden="true"]') || svg.getAttribute("aria-label") || svg.querySelector("title")) continue;
      wrong.push(`unhidden, unnamed icon: ${svg.outerHTML.slice(0, 90)}`);
    }
    return wrong;
  }, dialog);

// --- what is said, and where focus is ----------------------------------------

/** A page that keeps a log of what its live regions say. */
async function newPage(options = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 }, permissions: ["clipboard-write", "clipboard-read"], ...options });
  await context.route(TYPEAHEAD, (route) => route.abort());
  await context.addInitScript(() => {
    window.said = [];
    const regions = '[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]';
    const watch = () =>
      new MutationObserver((changes) => {
        const heard = new Set();
        for (const { target, addedNodes } of changes) {
          const at = target.nodeType === 1 ? target : target.parentElement;
          const region = at?.closest(regions);
          if (region) heard.add(region);
          // Only an alert is dependably read when it arrives with its words already in it.
          else
            for (const el of addedNodes)
              if (el.nodeType === 1) for (const alert of [el, ...el.querySelectorAll('[role="alert"]')]) if (alert.matches('[role="alert"]')) heard.add(alert);
        }
        for (const region of heard) {
          const hidden = region.closest('[aria-hidden="true"], [inert]');
          const text = region.textContent.trim();
          if (text && !hidden) window.said.push(text);
        }
      }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    if (document.documentElement) watch();
    else document.addEventListener("DOMContentLoaded", watch);
  });
  return context.newPage();
}
const hush = (page) =>
  page.evaluate(() => {
    window.said.length = 0;
  });
const said = (page) => page.evaluate(() => window.said);
async function checkSaid(page, label, pattern) {
  const heard = await until("it to be said", async () => (await said(page)).some((text) => pattern.test(text))).catch(() => false);
  check(`${label} is announced`, Boolean(heard), await said(page));
}

const isFocused = (locator) => locator.evaluate((el) => el === document.activeElement).catch(() => false);
const focusName = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el === document.body ? "nothing" : `${el.tagName.toLowerCase()} “${(el.getAttribute("aria-label") ?? el.labels?.[0]?.innerText ?? el.innerText ?? "").slice(0, 60)}”`;
  });
async function checkFocusKept(page, label) {
  const name = await focusName(page);
  check(`${label}: focus is not lost`, name !== "nothing", name);
}
async function checkFocusOn(locator, label) {
  const ok = await until("focus", () => isFocused(locator)).catch(() => false);
  check(label, Boolean(ok), await focusName(locator.page()));
}

/** Press Tab until `locator` has focus, as someone without a mouse does. */
async function tabTo(page, locator, key = "Tab") {
  await locator.first().waitFor();
  for (let i = 0; i < 120; i++) {
    if (await isFocused(locator.first())) return;
    await page.keyboard.press(key);
  }
  throw new Error(`the keyboard never reached ${String(locator)}`);
}
async function press(page, locator, key = "Enter") {
  await tabTo(page, locator);
  await page.keyboard.press(key);
}
async function write(page, locator, text) {
  await tabTo(page, locator);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}

/** Tab through the whole page: everything is reached, in reading order, and shows that it has focus. */
async function walk(page, screen) {
  await hideDevtools(page);
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.getSelection().removeAllRanges();
    window.scrollTo(0, 0);
    // Tab starts again from the top.
    const top = document.createElement("span");
    top.tabIndex = -1;
    document.body.prepend(top);
    top.focus();
    top.remove();
    const looks = (el) =>
      [el, el.nextElementSibling, el.parentElement, el.closest("label")]
        .filter(Boolean)
        .map((node) => {
          const s = getComputedStyle(node);
          return [s.outlineStyle === "none" ? "" : `${s.outlineWidth} ${s.outlineColor}`, s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine].join();
        })
        .join("|");
    window.walked = [];
    window.stepWalk = () => {
      const last = window.walked.at(-1);
      if (last) last.rest = looks(last.el);
      const el = document.activeElement;
      if (el === document.body) return false;
      const box = el.getBoundingClientRect();
      window.walked.push({ el, focused: looks(el), seen: box.bottom > 0 && box.top < window.innerHeight && box.width > 0 });
      return window.walked.filter((step) => step.el === el).length < 2;
    };
  });
  for (let i = 0; i < 250; i++) {
    await page.keyboard.press("Tab");
    // Past the shortest transition, so that a ring is measured drawn.
    await page.waitForTimeout(40);
    if (!(await page.evaluate(() => window.stepWalk()))) break;
  }
  const { missed, unseen, plain, backwards } = await page.evaluate(() => {
    const name = (el) => `${el.tagName.toLowerCase()} ${(el.getAttribute("aria-label") ?? el.innerText ?? "").slice(0, 40) || el.id}`;
    const steps = window.walked;
    const met = new Set(steps.map((step) => step.el));
    const tabbable = [...document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")].filter(
      (el) => el.tabIndex >= 0 && !el.disabled && el.checkVisibility({ visibilityProperty: true }) && !el.closest("[inert]") && !(el.type === "radio" && !el.checked),
    );
    return {
      missed: tabbable.filter((el) => !met.has(el)).map(name),
      unseen: steps.filter((step) => !step.seen).map((step) => name(step.el)),
      plain: steps.filter((step) => step.rest && step.rest === step.focused).map((step) => name(step.el)),
      backwards: steps
        .filter((step, i) => i > 0 && steps[i - 1].el.compareDocumentPosition(step.el) & 2 && !steps.slice(0, i).some((s) => s.el === step.el))
        .map((step) => name(step.el)),
    };
  });
  check(`${screen}: Tab reaches everything, with no trap`, missed.length === 0, missed);
  check(`${screen}: in the order it reads`, backwards.length === 0, backwards);
  check(`${screen}: focus is always on screen`, unseen.length === 0, unseen);
  check(`${screen}: focus always shows`, plain.length === 0, plain);
}

/** Open a dialog from the keyboard, and check it does what a dialog has to. Leaves it open. */
async function openDialog(page, opener, screen) {
  await press(page, opener);
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  await dialog.waitFor();
  const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
  check(`${screen}: focus moves in`, Boolean(await until("focus to move in", inside).catch(() => false)), await focusName(page));
  const name = await dialog.evaluate((el) => el.getAttribute("aria-label") ?? document.getElementById(el.getAttribute("aria-labelledby"))?.innerText);
  check(`${screen}: it has a name`, Boolean(name), name);
  let left = null;
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < 25 && !left; i++) {
      await page.keyboard.press(key);
      // The guards at either end hand focus back a moment after they take it.
      // Under load that moment can be long, so give it up to a second.
      for (let waited = 0; waited < 1000 && !(await inside()); waited += 50) await page.waitForTimeout(50);
      if (!(await inside())) left = `${key} to ${await focusName(page)}`;
    }
  }
  check(`${screen}: focus stays in`, left === null, left);
  const reachable = await page.evaluate(() =>
    [...document.querySelectorAll("main a[href], main button, main input, main select, main textarea")]
      .filter((el) => !el.closest('[aria-hidden="true"], [inert]'))
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  check(`${screen}: the page behind is out of reach`, reachable.length === 0, reachable);
  return dialog;
}
async function closeDialog(page, dialog, opener, screen) {
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await checkFocusOn(opener, `${screen}: Escape closes it, and focus goes back`);
}

/** Every field has a name and points at words that exist. */
async function checkFields(page, screen) {
  const wrong = await page.evaluate(() =>
    [...document.querySelectorAll("main input:not([type=hidden]):not([type=file]), main select, main textarea, [role=dialog] input, [role=dialog] select")]
      .filter((el) => el.checkVisibility() && !el.closest('[aria-hidden="true"]'))
      .flatMap((el) => {
        const name = el.getAttribute("aria-label") || el.labels?.[0]?.innerText || document.getElementById(el.getAttribute("aria-labelledby"))?.innerText;
        const lost = (el.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && !document.getElementById(id));
        return [...(name ? [] : [`no name: ${el.outerHTML.slice(0, 100)}`]), ...lost.map((id) => `${name} is described by ${id}, which is not there`)];
      }),
  );
  check(`${screen}: every field has a name, and its descriptions exist`, wrong.length === 0, wrong);
}
/** The field says it is wrong, and which words say why. */
async function checkRefused(field, label, pattern) {
  const told = await field.evaluate((el) => ({
    invalid: el.getAttribute("aria-invalid"),
    text: (el.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.innerText ?? "")
      .join(" "),
  }));
  check(`${label}: the field is marked invalid and tied to the reason`, told.invalid === "true" && pattern.test(told.text), told);
}

/** Hold what the page asks the server until released, so that a waiting state can be looked at. */
async function hold(page, method) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const handler = async (route) => {
    if (!method || route.request().method() === method) await gate;
    await route.continue().catch(() => {});
  };
  await page.route(SERVER_FN, handler);
  return async () => {
    release();
    await page.unroute(SERVER_FN, handler);
  };
}
/** Lose the next writes, as a dropped connection does. */
async function dropWrites(page) {
  const handler = (route) => (route.request().method() === "POST" ? route.abort() : route.continue());
  await page.route(SERVER_FN, handler);
  return () => page.unroute(SERVER_FN, handler);
}
/** A button that is working says so, and keeps the focus it was pressed with. */
async function checkBusy(page, button, label) {
  const state = await until("the button to be busy", () =>
    button.evaluate((el) => (el.getAttribute("aria-busy") === "true" ? { disabled: el.getAttribute("aria-disabled"), text: el.textContent } : null)),
  ).catch(() => null);
  check(`${label}: the button says it is busy`, state?.disabled === "true", state);
  await page.waitForTimeout(100);
  await checkFocusKept(page, `${label}, while waiting`);
}

const goto = (page, path) => page.goto(`${APP}${path}`, { waitUntil: "networkidle" });
const sessionOf = (key, to) => db.query("update atproto_oauth_session set key = $2 where key = $1", [key, to]);

/** Sign in without a mouse. The account host's own pages are not Buttery's. */
async function keyboardSignIn(page, person) {
  await write(page, page.getByRole("combobox", { name: "Atmosphere handle" }), person.handle);
  await page.keyboard.press("Enter");
  await passPds(page, person);
  await page.waitForURL(/\/(household|households\/switch|onboarding|invite\/.+)$/);
  await page.waitForLoadState("networkidle");
}

// --- the screens --------------------------------------------------------------

async function signInScreen(page) {
  console.log("\n== sign in ==");
  await goto(page, "/login");
  await audit(page, "sign in");
  await walk(page, "sign in");
  await checkFields(page, "sign in");

  const field = page.getByLabel("Atmosphere handle");
  const actors = ["alice.example", "alicia.example", "alina.example"].map((handle, i) => ({ did: `did:plc:${i}`, handle, displayName: i ? undefined : "Alice Example" }));
  await page.route(TYPEAHEAD, (route) => route.fulfill({ json: { actors }, headers: { "access-control-allow-origin": "*" } }));
  await hush(page);
  await tabTo(page, field);
  await page.keyboard.type("ali", { delay: 60 });
  await page.getByRole("option").first().waitFor();
  const list = page.getByRole("listbox", { name: "Suggested handles" });
  const box = await field.evaluate((el) => ({
    role: el.getAttribute("role"),
    expanded: el.getAttribute("aria-expanded"),
    auto: el.getAttribute("aria-autocomplete"),
    controls: document.getElementById(el.getAttribute("aria-controls"))?.querySelectorAll('[role="option"]').length ?? 0,
  }));
  check("suggestions: the field is an open combobox that controls the list", box.role === "combobox" && box.expanded === "true" && box.controls === 3 && box.auto === "list", box);
  check("suggestions: options are named by handle", (await list.getByRole("option", { name: "@alicia.example" }).count()) === 1);
  await checkSaid(page, "suggestions: how many there are", /^3 suggestions/);
  await page.keyboard.press("ArrowDown");
  const active = await field.evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant"))?.innerText ?? null);
  check("suggestions: the arrow key marks the first, and focus stays in the field", active?.startsWith("@alice.example") && (await isFocused(field)), active);
  // Base UI hides the rest of the page while the list is open, as react-aria does. Tab closes the list first.
  await audit(page, "sign in, suggestions open", { list: true, allow: ["aria-hidden-focus", "label-title-only"] });
  await tabTo(page, field, "Shift+Tab");
  if (!(await list.isVisible())) {
    await page.keyboard.type("c");
    await list.waitFor();
  }
  const typed = await field.inputValue();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  check(
    "suggestions: Escape closes them and keeps the text",
    (await field.inputValue()) === typed && (await field.getAttribute("aria-expanded")) === "false",
    await field.inputValue(),
  );

  await page.route("**/api/auth/**", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 400, json: { message: "That handle could not be found." } }) : route.continue(),
  );
  await hush(page);
  await write(page, field, "nobody.example");
  await press(page, page.locator("form").getByRole("button", { name: "Sign in" }));
  await page.getByText("That handle could not be found.").waitFor();
  await checkSaid(page, "sign in: the error", /could not be found/);
  await checkRefused(field, "sign in", /could not be found/);
  await checkFocusKept(page, "sign in, refused");
  const described = await field.evaluate((el) =>
    el
      .getAttribute("aria-describedby")
      .split(" ")
      .map((id) => document.getElementById(id)?.innerText)
      .join(" "),
  );
  check("sign in: the hint is still tied to the field beside the error", /account host/.test(described), described);
  await audit(page, "sign in, error");
  await page.unroute("**/api/auth/**");
}

async function onboardingScreens(page) {
  console.log("\n== onboarding ==");
  if (!page.url().endsWith("/onboarding")) throw new Error(`the owner is already in a household: ${page.url()}`);
  await audit(page, "onboarding");
  await walk(page, "onboarding");
  await press(page, page.getByRole("button", { name: "Join a household" }));
  await page.getByLabel("Paste your invite link").waitFor();
  await audit(page, "onboarding, join");
  await walk(page, "onboarding, join");
  await hush(page);
  await press(page, page.getByRole("button", { name: "Open invite" }));
  await checkSaid(page, "onboarding, join: the error", /full invite link/);
  await checkRefused(page.getByLabel("Paste your invite link"), "onboarding, join", /full invite link/);
  await hush(page);
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  if (await copy.count()) {
    await press(page, copy);
    await checkSaid(page, "onboarding, join: the copied handle", /copied/i);
  }

  const chip = page.getByRole("button", { name: "Create a household" }).first();
  await tabTo(page, chip, "Shift+Tab");
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Household name");
  await name.waitFor();
  check("onboarding, create: the name is marked required", (await name.getAttribute("required")) !== null || (await name.getAttribute("aria-required")) === "true");
  await checkFields(page, "onboarding, create");
  await audit(page, "onboarding, create");
  await createForm(page, "onboarding, create", { name, handle: page.getByLabel("Groups handle"), submit: page.locator("form").getByRole("button", { name: /Creat/ }), as: NAME });
  await page.waitForURL(`${APP}/household`);
  await checkSaid(page, "arriving: the new page's title", /· Buttery$/);
  await checkFocusKept(page, "arriving on a new page");
  await page.waitForLoadState("networkidle");
  check("onboarding: a household can be made with the keyboard alone", (await householdNamed(NAME))?.state === "active");
}

/** The create form, wherever it is: checking, refused, failed, then sent. Keyboard only. */
async function createForm(page, screen, { name, handle, submit, as, dialog = false }) {
  let release = await hold(page, "GET");
  await hush(page);
  await write(page, name, as);
  await page.getByText("Checking…").waitFor();
  await audit(page, `${screen}, checking the handle`, { dialog });
  check(`${screen}: a check in progress is not read out`, !(await said(page)).some((text) => /checking/i.test(text)), await said(page));
  await release();
  await page.getByText(/^Available/).waitFor();
  await checkSaid(page, `${screen}: a free handle`, /^Available/);

  await hush(page);
  await write(page, handle, "quiet-please");
  await page.getByText(/^(Available|Taken)/).waitFor();
  const heard = await said(page);
  check(`${screen}: one answer for one handle, not one a keystroke`, heard.length <= 2, heard);

  await hush(page);
  await write(page, handle, "not allowed!");
  await checkSaid(page, `${screen}: a refused handle`, /Not allowed/);
  await checkRefused(handle, `${screen}, refused handle`, /Not allowed/);
  await audit(page, `${screen}, handle refused`, { dialog });
  await press(page, submit);
  await checkFocusOn(handle, `${screen}: sending a refused handle puts focus on it`);

  await write(page, handle, `c-${stamp}-${as.at(-1)}${screen.length}`);
  await page.getByText("Available", { exact: true }).waitFor();
  const restore = await dropWrites(page);
  await hush(page);
  await press(page, submit);
  await page.locator('[role="alert"]:not(:empty)').first().waitFor();
  await checkSaid(page, `${screen}: a failure`, /./);
  await checkFocusKept(page, `${screen}, failed`);
  await audit(page, `${screen}, failed`, { dialog });
  await restore();

  release = await hold(page, "POST");
  await hush(page);
  await press(page, submit);
  await checkBusy(page, submit, screen);
  await checkSaid(page, `${screen}: that it is working`, /Creating…/);
  await release();
}

async function settingsScreens(page) {
  console.log("\n== household settings, as an owner ==");
  await goto(page, "/settings/household");
  await section(page, "Household account").getByText("Connected", { exact: true }).waitFor();
  await audit(page, "settings, owner");
  await walk(page, "settings, owner");
  await checkFields(page, "settings, owner");

  const rename = page.getByRole("button", { name: "Rename" });
  await press(page, rename);
  const field = page.getByLabel("Household name");
  await checkFocusOn(field, "rename: focus moves to the field");
  await audit(page, "settings, renaming");
  await hush(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await checkSaid(page, "rename: the error", /Give your household a name/);
  await checkRefused(field, "rename", /Give your household a name/);
  await press(page, page.getByRole("button", { name: "Cancel" }));
  await checkFocusOn(rename, "rename: cancelling gives focus back");
  await press(page, rename);
  await write(page, field, `${NAME} two`);
  await page.keyboard.press("Enter");
  await title(page, `${NAME} two`).waitFor();
  await checkFocusOn(rename, "rename: saving gives focus back");
  await press(page, rename);
  await write(page, field, NAME);
  await page.keyboard.press("Enter");
  await title(page, NAME).waitFor();

  for (const [button, screen] of [
    ["Leave household", "leave dialog"],
    ["Delete household", "delete dialog"],
  ]) {
    const opener = page.getByRole("button", { name: button });
    const dialog = await openDialog(page, opener, screen);
    await audit(page, screen, { dialog: true });
    await closeDialog(page, dialog, opener, screen);
  }
}

/** Make the two kinds of invite with the keyboard, and take one back. Returns the link. */
async function inviteScreens(page) {
  console.log("\n== inviting ==");
  await goto(page, "/settings/household");
  const submit = page.getByRole("button", { name: "Create invite" });
  await hush(page);
  await press(page, submit);
  await checkSaid(page, "invite: the error", /Enter the handle/);
  await checkRefused(page.getByLabel("Handle to invite"), "invite", /Enter the handle/);
  await tabTo(page, page.getByRole("radio", { name: /Invite a handle/ }), "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  check("invite: the arrow key picks the other kind", await page.getByRole("radio", { name: /Shareable link/ }).isChecked());
  await checkFields(page, "invite, shareable link");
  const release = await hold(page, "POST");
  await hush(page);
  await press(page, submit);
  await checkBusy(page, submit, "invite");
  await release();
  await page.getByText("Invite link", { exact: true }).waitFor();
  await checkSaid(page, "invite: that the link is ready", /link/i);
  await checkFocusKept(page, "invite, made");
  await checkFields(page, "invite, link shown");
  await audit(page, "settings, invite link shown");
  await hush(page);
  await press(page, page.getByRole("button", { name: "Copy", exact: true }));
  await checkSaid(page, "invite: that it is copied", /copied/i);
  const link = await page.locator("input[readonly]").inputValue();

  // A second one, to take back: what had focus goes with it.
  await tabTo(page, submit, "Shift+Tab");
  await page.keyboard.press("Enter");
  await until("a second invite", async () => (await page.getByRole("button", { name: "Revoke" }).count()) === 2);
  const dialog = await openDialog(page, page.getByRole("button", { name: "Revoke" }).first(), "revoke dialog");
  await hush(page);
  await press(page, dialog.getByRole("button", { name: "Revoke" }));
  await until("the invite to go", async () => (await page.getByRole("button", { name: "Revoke" }).count()) === 1);
  await page.waitForTimeout(300);
  await checkFocusOn(page.getByRole("heading", { name: "Invites" }), "invite, revoked: focus goes to the heading when the row goes");
  await checkSaid(page, "invite: that it is revoked", /revoked/);
  return link;
}

/** With someone else in the household, an owner has buttons for each person. */
async function memberButtons(page) {
  console.log("\n== an owner takes someone out ==");
  await goto(page, "/settings/household");
  await audit(page, "settings, owner of two");
  const members = section(page, /^Members/);
  const about = await members
    .getByRole("button", { name: /Remove|Make owner|Add all recipes/ })
    .evaluateAll((all) => all.map((el) => document.getElementById(el.getAttribute("aria-describedby"))?.innerText ?? ""));
  check("members: each button says who it is about", about.length === 4 && about.every((name) => name.startsWith("@")), about);
  const opener = members.getByRole("button", { name: "Remove" });
  const dialog = await openDialog(page, opener, "remove dialog");
  await hush(page);
  await press(page, dialog.getByRole("button", { name: "Remove" }));
  await checkSaid(page, "members: that someone was removed", /^Removed @/);
  await checkFocusOn(page.getByRole("heading", { name: "Members (1)" }), "members: focus goes to the heading when the row goes");
}

async function joinScreens(link) {
  console.log("\n== being invited ==");
  const guest = await newPage();
  await guest.goto(link, { waitUntil: "networkidle" });
  await guest.getByRole("button", { name: "Sign in to accept" }).waitFor();
  await audit(guest, "invite, signed out");
  await walk(guest, "invite, signed out");
  await goto(guest, "/invite/not-a-real-token");
  await audit(guest, "invite, not valid");
  await goto(guest, "/login");
  await keyboardSignIn(guest, SOUS);
  await guest.goto(link, { waitUntil: "networkidle" });
  const accept = guest.getByRole("button", { name: "Accept invite" });
  await accept.waitFor();
  await audit(guest, "invite, signed in");
  let restore = await dropWrites(guest);
  await hush(guest);
  await press(guest, accept);
  await checkSaid(guest, "invite, signed in: a failure", /./);
  await checkFocusKept(guest, "invite, failed");
  await restore();
  restore = await hold(guest, "POST");
  await press(guest, accept);
  await checkBusy(guest, accept, "invite, accepting");
  await restore();
  await guest.waitForURL(`${APP}/household`);
  check("joining works with the keyboard alone", Boolean(await until("the member", async () => (await membersOf(await householdNamed(NAME)))[SOUS.did])));

  await goto(guest, "/settings/household");
  check("a member has no owner's buttons", (await guest.getByRole("button", { name: /Rename|Delete household/ }).count()) === 0);
  await audit(guest, "settings, member");
  await walk(guest, "settings, member");
  return guest;
}
async function membersOf(home) {
  const { group } = spaceOf(home);
  const { body } = await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", { group, space: `at:space/${group}/org.atgrp.members/self`, collection: "org.atgrp.membership" });
  return Object.fromEntries((body.records ?? []).map((r) => [r.rkey ?? r.uri.split("/").at(-1), true]));
}

async function recipeScreens(page) {
  console.log("\n== the recipe box ==");
  const home = await householdNamed(NAME);
  await goto(page, "/household/recipes");
  await audit(page, "recipe box, empty");
  await goto(page, "/household/recipes/new");
  await audit(page, "new recipe");
  await write(page, page.locator("#f-name"), TOAST);
  const lists = page.locator("textarea:not(#f-text)");
  await write(page, lists.nth(0), "2 slices bread");
  await write(page, lists.nth(1), "Toast the bread.");
  await tabTo(page, page.getByLabel("Where did this come from?"));
  await page.locator("#f-attr").selectOption("person");
  await audit(page, "new recipe, filled in");
  await checkFields(page, "new recipe, filled in");
  await walk(page, "new recipe");
  await write(page, page.getByPlaceholder("Deb Perelman"), "Gran");
  const save = page.getByRole("button", { name: `Save to ${NAME}` });
  await press(page, save);
  await page.waitForURL((url) => /\/household\/recipes\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith("/new"));
  await title(page, TOAST).waitFor();
  check("a recipe can be saved with the keyboard alone", Boolean(await one("select 1 from recipe where name = $1", [TOAST])));
  const toast = (await one("select id from recipe where name = $1", [TOAST])).id;
  await until("its write", async () => (await recordsIn(home, "recipes.buttery.savedRecipe", CHEF)).size > 0);

  // One of each state beside it: a public one from elsewhere, and a draft from before groups.
  const elsewhere = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
  await db.query(
    "insert into recipe (id, origin, visibility, name, did, rkey, uri, cid) values ($1, 'sync', 'public', $2, $3, $1, $4, 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm')",
    [PIE, `C-${stamp} pie`, elsewhere, `at://${elsewhere}/exchange.recipe.recipe/${PIE}`],
  );
  await db.query("insert into recipe (id, origin, visibility, name) values ($1, 'local', 'draft', $2)", [STEW, `C-${stamp} stew`]);
  for (const id of [PIE, STEW]) {
    await db.query("insert into recipe_ingredient (recipe_id, ordinal, text) values ($1, 0, 'water')", [id]);
    await db.query("insert into recipe_instruction (recipe_id, ordinal, text) values ($1, 0, 'Heat.')", [id]);
    await db.query("insert into household_recipe (household_id, recipe_id, added_by_did) values ($1, $2, $3)", [home.id, id, CHEF.did]);
  }
  await goto(page, "/household/recipes");
  for (const state of ["Draft — only in Buttery", "Household only", "Public"]) {
    check(`recipe box: “${state}” is said in words`, (await page.getByRole("img", { name: state }).count()) >= 1);
  }
  await audit(page, "recipe box");
  await walk(page, "recipe box");
  for (const [id, state] of [
    [toast, "household only"],
    [STEW, "draft"],
    [PIE, "public"],
  ]) {
    await goto(page, `/household/recipes/${id}`);
    await audit(page, `recipe page, ${state}`);
  }
  await walk(page, "recipe page");
  const title0 = await page.title();
  await goto(page, "/household/recipes");
  check("the page title changes with the page", (await page.title()) !== title0, title0);

  console.log("\n== collections ==");
  await press(page, page.getByRole("button", { name: "Show collections" }));
  await checkFocusKept(page, "opening collections");
  const create = page.getByRole("textbox", { name: /collection/i }).first();
  await press(page, page.getByRole("button", { name: /new collection/i }).first());
  await create.waitFor();
  await page.keyboard.type(SHELF);
  await page.keyboard.press("Enter");
  const nav = page.getByRole("navigation", { name: "Recipe collections" });
  await nav.getByRole("link", { name: SHELF }).waitFor();
  check("a collection can be made with the keyboard alone", true);
  await until("the collection's write", async () => (await one("select publish_state from recipe_collection where name = $1", [SHELF]))?.publish_state === "synced");
  await audit(page, "collections");
  await walk(page, "collections");
  await press(page, nav.getByRole("link", { name: SHELF }));
  await page.waitForURL(/c=/);
  await audit(page, "one collection, empty");
  const edit = page.getByRole("button", { name: `Edit ${SHELF}` });
  const dialog = await openDialog(page, edit, "edit collection dialog");
  await checkFields(page, "edit collection dialog");
  await audit(page, "edit collection dialog", { dialog: true });
  await closeDialog(page, dialog, edit, "edit collection dialog");
}

async function secondHousehold(page) {
  console.log("\n== another household ==");
  await goto(page, "/settings/household");
  const opener = page.getByRole("button", { name: "create another" });
  const dialog = await openDialog(page, opener, "create another dialog");
  await checkFields(page, "create another dialog");
  await audit(page, "create another dialog", { dialog: true });
  await hush(page);
  const name = page.getByLabel("New household name");
  const submit = dialog.getByRole("button", { name: /^(Create another|Creating|Loading)/ });
  await press(page, submit);
  await checkRefused(name, "create another dialog", /Give the new household a name/);
  await checkFocusOn(name, "create another dialog: a missing name gets focus");
  await closeDialog(page, dialog, opener, "create another dialog");
  await press(page, opener);
  await createForm(page, "create another dialog", { name, handle: page.getByLabel("Groups handle"), submit, as: SECOND, dialog: true });
  await title(page, SECOND).waitFor();
  await page.waitForTimeout(400);
  await checkFocusKept(page, "another household made");

  await goto(page, "/households/switch");
  await audit(page, "choose a household");
  await walk(page, "choose a household");
  const described = await page.getByRole("button", { name: "Enter" }).evaluateAll((all) =>
    all.map((el) =>
      (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.innerText ?? "")
        .join(" "),
    ),
  );
  check(
    "choose a household: each button says which household it is for",
    described.length >= 2 && new Set(described).size === described.length && described.every(Boolean),
    described,
  );
}

/** Without its stored grant, the server answers as it does a sign-in from before households had accounts. */
async function reauthDialog(page) {
  console.log("\n== asked for new permission ==");
  await goto(page, "/settings/household");
  await press(page, page.getByRole("button", { name: "create another" }));
  await write(page, page.getByLabel("New household name"), `C-${stamp} never`);
  await page.getByText(/^Available/).waitFor();
  await sessionOf(CHEF.did, `aside:${CHEF.did}`);
  try {
    const submit = page.getByRole("dialog").getByRole("button", { name: "Create another" });
    await press(page, submit);
    const dialog = page.getByRole("dialog", { name: "Buttery needs new permissions" });
    await dialog.waitFor({ timeout: 15_000 });
    const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
    check("reauth dialog: focus moves in", Boolean(await until("focus", inside).catch(() => false)), await focusName(page));
    await audit(page, "reauth dialog", { dialog: true });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await checkFocusOn(submit, "reauth dialog: Escape closes it alone, and focus goes back to the button");
  } finally {
    await sessionOf(`aside:${CHEF.did}`, CHEF.did);
  }
}

async function oldHousehold(owner, member) {
  console.log("\n== a household from before groups ==");
  await seed();
  await db.query("update household set name = $2 where id = $1", [HH, OLD]);
  await openOld(member, SOUS);
  await goto(member, "/settings/household");
  await audit(member, "old household, member");
  await openOld(owner, CHEF);
  check("old household: drafts are said in words", (await owner.getByRole("img", { name: "Draft — only in Buttery" }).count()) >= 2);
  await audit(owner, "old household, recipe box");
  await goto(owner, "/settings/household");
  const card = section(owner, "Household account");
  await card.getByText("Available", { exact: true }).waitFor();
  await audit(owner, "convert");
  await walk(owner, "convert");
  await checkFields(owner, "convert");
  const handle = card.getByLabel("Groups handle");
  const submit = card.getByRole("button", { name: /Convert/ });
  await hush(owner);
  await write(owner, handle, "-no-");
  await checkSaid(owner, "convert: a refused handle", /hyphen/);
  await checkRefused(handle, "convert", /hyphen/);
  await write(owner, handle, `c-${stamp}-old`);
  await card.getByText("Available", { exact: true }).waitFor();
  let restore = await dropWrites(owner);
  await hush(owner);
  await press(owner, submit);
  await card.getByRole("alert").waitFor();
  await checkSaid(owner, "convert: a failure", /./);
  await checkFocusKept(owner, "convert, failed");
  await audit(owner, "convert, failed");
  await restore();
  await sessionOf(SOUS.did, `aside:${SOUS.did}`);
  try {
    restore = await hold(owner, "POST");
    await hush(owner);
    await press(owner, submit);
    await checkBusy(owner, submit, "convert");
    await checkSaid(owner, "convert: that it is working", /Converting…/);
    await restore();
    const done = card.getByText("Your household is a group now.");
    await done.waitFor({ timeout: 20_000 });
  } finally {
    await sessionOf(`aside:${SOUS.did}`, SOUS.did);
  }
  const focused = await owner.evaluate(() => document.activeElement.innerText);
  check(
    "convert: focus moves to what happened, which says who is not in yet",
    focused?.startsWith("Your household is a group now.") && focused.includes(`Not in the group yet: ${SOUS.handle}`),
    focused,
  );
  const shows = await owner.evaluate(() => {
    const s = getComputedStyle(document.activeElement);
    return s.outlineStyle !== "none" || s.boxShadow !== "none";
  });
  check("convert: …and that focus shows", shows, shows);
  await card.getByText("Connected", { exact: true }).waitFor();
  await audit(owner, "converted, one not in the group yet");
  check("convert: works with the keyboard alone", (await membersOnHost(await householdNamed(OLD)))[CHEF.did]?.length > 0);
}

async function motion(page) {
  console.log("\n== motion ==");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/login", "/settings/household", "/household/recipes", `/household/recipes/${SOUP}`]) {
    await goto(page, path);
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.effect.getComputedTiming().duration > 20)
        .map((a) => a.animationName ?? a.transitionProperty),
    );
    const slow = await page.evaluate(() => {
      const found = new Set();
      const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      const ms = (all) => Math.max(...all.split(",").map((one) => Number.parseFloat(one) * (one.trim().endsWith("ms") ? 1 : 1000)));
      while (nodes.nextNode()) {
        const s = getComputedStyle(nodes.currentNode);
        if (ms(s.transitionDuration) > 20 || (s.animationName !== "none" && ms(s.animationDuration) > 20)) found.add(nodes.currentNode.className?.toString().slice(0, 80));
      }
      return [...found].slice(0, 5);
    });
    check(`${path.replace(SOUP, "<recipe>")}: nothing moves when motion is turned down`, moving.length + slow.length === 0, { moving, slow });
  }
}

/** The member, for a run of a part that comes after joining. */
async function joined(owner) {
  const guest = await newPage();
  await goto(guest, "/login");
  await keyboardSignIn(guest, SOUS);
  await invite(owner, guest);
  return guest;
}
async function deleteHousehold(page) {
  await goto(page, "/settings/household");
  const opener = page.getByRole("button", { name: "Delete household" });
  await press(page, opener);
  await press(page, page.getByRole("dialog").getByRole("button", { name: "Delete household" }));
  await page.waitForURL(/\/(onboarding|households\/switch|household)$/, { timeout: 20_000 });
}
/** A run that was stopped leaves its households behind, and then there is no onboarding to look at. */
async function clearLeftovers() {
  for (const { did } of [CHEF, SOUS]) await db.query("delete from household where name like 'C-%' and created_by_did = $1", [did]);
}
async function cleanUp() {
  const named = [NAME, `${NAME} two`, SECOND, OLD];
  const ids = (await db.query("select id from household where name = any($1)", [named])).rows.map((row) => row.id);
  const recipes = (await db.query("select id from recipe where name like $1", [`C-${stamp}%`])).rows.map((row) => row.id);
  await db.query("delete from household where id = any($1)", [ids]);
  await unseed();
  await db.query("delete from recipe where id = any($1)", [recipes]);
}

// --- the run --------------------------------------------------------------------

await run(async () => {
  try {
    await clearLeftovers();
    const owner = await newPage();
    if (!only || only.includes("sign in")) await signInScreen(owner);
    await goto(owner, "/login");
    await keyboardSignIn(owner, CHEF);
    check("signing in works with the keyboard alone", owner.url().startsWith(APP));
    if (only) await makeHousehold(owner, NAME);
    let link;
    let member;
    // A part that breaks off is one failure, and the rest is still looked at.
    for (const [part, steps] of Object.entries({
      onboarding: () => onboardingScreens(owner),
      settings: () => settingsScreens(owner),
      inviting: async () => {
        link = await inviteScreens(owner);
      },
      joining: async () => {
        member = await joinScreens(link);
        await memberButtons(owner);
      },
      recipes: () => recipeScreens(owner),
      "another household": () => secondHousehold(owner),
      "new permission": () => reauthDialog(owner),
      "old household": async () => oldHousehold(owner, member ?? (await joined(owner))),
      motion: () => motion(owner),
    })) {
      if (only && !only.includes(part)) continue;
      try {
        await steps();
      } catch (err) {
        check(`${part}: finished`, false, String(err instanceof Error ? err.stack : err).slice(0, 900));
        await shot(owner, `broke-${part}`);
        await owner.unroute(SERVER_FN).catch(() => {});
      }
    }
    console.log("\n== clean up ==");
    for (const name of [OLD, SECOND, NAME]) {
      const { id } = (await householdNamed(name)) ?? {};
      if (!id) continue;
      await db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [id, CHEF.did]);
      await deleteHousehold(owner);
      await until(`${name} to go`, async () => (await one("select deleted_at from household where id = $1", [id])).deleted_at);
    }
  } finally {
    console.log("\n== axe, critical and serious, by screen ==");
    for (const [screen, count] of tally) console.log(`${String(count).padStart(4)}  ${screen}`);
    console.log("\n== colour pairs under AA ==");
    for (const [pair, { ratio, needs, theme, screens, eg }] of pairs)
      console.log(`      ${pair}  ${ratio} (needs ${needs}), ${theme}, ${screens.size} screens, e.g. ${[...screens][0]}: ${eg}`);
    console.log("\n== moderate and minor ==");
    for (const [text, screens] of notes) console.log(`      ${text}  [${[...screens].join("; ")}]`);
    await cleanUp();
  }
});
