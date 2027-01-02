# Buttery Design System

**Buttery** is a social recipe and kitchen-management app built on **atproto**. The
name is the *noun*: a buttery is a pantry — a room where the good stuff is kept.
Recipes live as portable atproto records in the user's own PDS, so many apps can
share one public recipe database; private household collections, meal planning and
cook mode sit on top.

Live: <https://buttery.recipes/>

## The aesthetic: neo-brutalism

The design language is **neo-brutalism** — 2px ink outlines on everything, flat
fills, hard un-blurred offset shadows, and controls that behave like physical
stickers (lift on hover, sink on press). Two influences feed into it:

1. **Betty Crocker cookbooks** — red-and-white gingham, confident 1950s American
   kitchen graphics, heritage warmth.
2. **Gen-Z pop-art butter sticks** — flat bold color, thick ink outlines,
   sticker-like hard offsets.

The blend, in the brand's own words: *a 1950s grocery ad reprinted as a sticker
pack.* Heritage shapes, modern loudness, neo-brutalist construction.

> **Terminology note.** The source `docs/BRAND.md` calls this construction "the
> pop-art kit". The design system standardises on **neo-brutalism** as the name
> for the same set of rules — 2px borders, hard shadows, sticker physics, flat
> fills, no gradients or glass. Both names describe the same thing; prefer
> "neo-brutalism" in new docs.

## Products

There is one product — the Buttery web app — with two surface families, and one
supporting service with no UI:

| Surface | What it is | UI kit |
| --- | --- | --- |
| Public web (`buttery.recipes`) | Marketing landing, sign-in, public recipe pages, legal pages, `COMING_SOON` holding page | `ui_kits/marketing/` |
| Signed-in app | Nav-rail shell, pantry home, household management, onboarding, invites | `ui_kits/app/` |
| `pipeline` | BullMQ workflows (incl. the atproto sweep) + the Bull Board UI | Bull Board's own UI, not Buttery-branded |

The app includes the recipe box, collections, planner, shopping list,
randomizer, household management and cook mode. The portable click-throughs
cover a subset. Production TSX and CSS are authoritative. Run
`pnpm --filter @buttery/web design:gallery` in the repository and open
`http://127.0.0.1:4173/design/index.html` to see the live components.

Stack: TanStack Start + React + Tailwind v4 + **shadcn/ui on Base UI primitives
(`base-nova` style)**, Postgres via Kysely. shadcn components are vendored into
`src/components/ui/` and edited in place — the neo-brutalist construction lives
inside those files, and app code composes primitives rather than restyling them.

## Sources this system was built from

- **Codebase** (attached, read-only local folder `buttery/`) — a pnpm monorepo:
  - `services/web/` — the app. `src/styles.css` is the token source of truth;
    `src/components/ui/*.tsx` is the component inventory; `src/routes/*.tsx` are
    the screens.
  - `services/pipeline/` — background workflows.
  - `packages/lexicons/` — atproto lexicon definitions.
  - `docs/BRAND.md` — the brand guide, copied verbatim to
    `guidelines/BRAND-source.md`.
  - `docs/ECOSYSTEM.md`, `docs/research/*` — atproto architecture notes.
- **Live site** — <https://buttery.recipes/>
- No Figma file, no slide deck, and no design mocks were provided.

## Index

| Path | What's in it |
| --- | --- |
| `styles.css` | The single entry point consumers link. `@import` lines only. |
| `tokens/` | `fonts` · `colors` · `typography` · `spacing` · `elevation` · `motion` · `base` · `brand-utilities` |
| `components/core/` | `Button` `Badge` `Card` `Alert` `Separator` |
| `components/forms/` | `Input` `Select` `Textarea` `Label` `Field` `Checkbox` + `CheckboxRow` `Radio` + `RadioCard` `Switch` |
| `components/feedback/` | `Skeleton` `Spinner` `Tooltip` `Toast` + `useToasts` |
| `components/navigation/` | `Sidebar` `DropdownMenu` `Sheet` |
| `components/disclosure/` | `Accordion` |
| `components/overlay/` | `Dialog` + `ConfirmDialog` |
| `components/brand/` | `ButterStick` `GinghamBand` |
| `ui_kits/marketing/` | Public web click-through (landing, login, recipe detail) |
| `ui_kits/app/` | Signed-in app click-through (nav rail, pantry, household, onboarding) |
| `ui_kits/shared/` | `Chrome.jsx` — Header, Footer, Icon helper, recipe image slot |
| `templates/marketing-page/` | Starting template — public-web page shell (header, hero, feature grid, footer) |
| `templates/app-screen/` | Starting template — signed-in shell (header, nav rail, content column, footer) |
| `guidelines/` | Foundation specimen cards + `BRAND-source.md` (verbatim source brand doc) |
| `assets/` | Favicons, PWA logos, OG image (all placeholder-mark based) |
| `SKILL.md` | Agent-Skills front matter for use outside this project |

Every `.jsx` component has a sibling `.d.ts` (props contract) and `.prompt.md`
(one-line "what & when", usage example, variant notes).

---

# CONTENT FUNDAMENTALS

## Voice

Warm, direct, and dry-witted — a crisp, practical kitchen companion, not a brand or an essayist. Short sentences, concrete nouns, zero fluff. Butter puns are allowed but **capped at one per screen** — the landing page spends its one on "spread generously" and then plays it straight.

## Anti-patterns (no "Claudisms")

- **No negative-parallelism ("It's not X — it's Y") drama.** Don't define things by what they aren't ("This isn't a separate document, it's the markup itself", "That's not a limitation, it's the point"). State what the thing is and what it does.
- **No throat-clearing or self-important wind-ups.** Cut phrases like "The single most useful thing to know", "The tension worth naming", "The whole point."
- **Don't over-explain mechanics in helper copy.** Tell the user the outcome in one crisp sentence rather than lecturing them on how the database or UI state works.
- **Don't force kitchen metaphors where plain words are clearer.** "Pantry" is `/household` and "recipe box" is your saved recipes; don't stretch into "half-full pantries" or "stealing from the network" when plain words work better.
- **Easy on the em dashes.** Don't chain em dashes into every sentence in place of periods, commas, or parentheses.

## Person

**You / your** for the reader. **We** almost never appears; when the product must
speak as itself it says what it does rather than what it feels ("Buttery keeps
your recipes on your own Atmosphere account"). Never "our platform", never "users".

Buttery uses the reader's own possessive constantly: *your pantry*, *your
household*, *your invitations*, *your own Atmosphere account*, *your recipes*.

## Casing and punctuation

- **Sentence case everywhere** — headings, buttons, labels, badges. No Title Case.
- Buttons and labels take no terminal punctuation; body copy does.
- Dialog titles are questions ending in `?` — "Leave this household?", "Delete
  this household?", "Create another household?"
- Real typographic characters: `—` em dashes (spaced), `·` middots as metadata
  separators, `…` a single ellipsis character in pending labels, curly apostrophes.
- Say **Atmosphere** to people ("your Atmosphere account", "account host"); the
  sign-in label is "Atmosphere handle". `atproto`, always lowercase, is for code and
  text about the protocol itself. `Bluesky` is capitalised.
- The dictionary joke is set as a real dictionary entry: **but·ter·y** *(noun)*.

## Buttons say what they do

| Do | Don't |
| --- | --- |
| Sign in with Atmosphere | Get started |
| Save recipe · Fetch · Open invite | Submit |
| Create a household · Create invite | Continue |
| Leave · Delete household | Yes, I'm sure |
| Back to the pantry | ← Back |

Pending states swap the label to a present-progressive with an ellipsis:
"Fetching…", "Redirecting…".

## Headings and eyebrows

The house pattern is a butter `Badge` eyebrow, then a display-font `h1`, then a
muted lead paragraph:

> `A social recipe box on the open web`
> **Good recipes, spread generously.**
> but·ter·y *(noun)* — a pantry; a room where the good stuff is kept…

Section headings are short and domestic: "What's in the pantry", "Fresh from the
pantry", "Your pantry", "The pantry" (the nav group label), "Join a household",
"Welcome to the pantry", "Starting fresh?", "Danger zone".

## Empty and unbuilt states

Empty states explain and reassure rather than prompt — "When someone invites you
to their household, it'll appear here for you to accept. Waiting for an invite is
the easiest way in — you don't need to create anything yourself." Unbuilt features
stay visible in the nav with a `soon` chip: the roadmap is part of the copy.

## Honesty about the Atmosphere

Never hide where recipes live — say plainly that they are in the user's own account
and that they can leave with everything. "Buttery doesn't host accounts — you
bring your own." Portability is a feature, described in plain words, not jargon.

## Crisp, practical kitchen companion (no "Claudisms")

- **Short sentences, concrete nouns, zero fluff.** Lead with what the control or
  screen does for the cook right now.
- **Outcome-first helper & dialog copy.** State the user-visible outcome in one
  or two crisp sentences. Never lecture the user on database internals,
  soft-deletes, or why two tables can't be merged.
- **No negative-parallelism wind-ups.** Never write *"It's not X — it's Y"*,
  *"That's not a limitation, it's the point"*, *"The tension worth naming"*, or
  dramatic fragments (*"The whole point."*). State what the thing *is* directly.
- **No over-explaining.** Don't narrate what a control isn't before saying what
  it is.
- **No forced metaphors where plain words are clearer.** Use *pantry* and *recipe
  box* as product nouns, not as an excuse for *"two half-full pantries"* or
  *"things worth stealing"*.

## Emoji

**None.** Zero emoji appear anywhere in the product, and none belong in Buttery
copy. Iconography does that job (see ICONOGRAPHY).

## Sample copy to imitate

- "The whole point. Recipes rendered huge and glare-proof for the counter — no
  sleep, no scrolling with buttery thumbs."
- "Can't decide? Roll the dice, dinner picks itself."
- "Lay the week out on the table before it starts."
- "Share this link with the person you're inviting. It's the only time it's shown."
- "Most people only need one household. If you really need a separate space,
  create another."
- "© 2026 Buttery — the pantry where the good stuff is kept."

---

# VISUAL FOUNDATIONS

## Color

Warm from top to bottom. **No pure `#000` or `#FFF` exists in light mode** — the
darkest value is ink `#2a1e12` (a brown-black) and the lightest is paper
`#fffdf4`. Four brand colors do everything: butter `#ffd84d`, Crocker red
`#e2231a`, ink, cream `#fff6e3`.

Dark mode is called **"toasted"**: butter and a lifted red `#ff6242` glowing on
deep brown-black `#1c1106`, like butter on dark toast. **Butter yellow is byte-identical
in both themes** — it is the brand constant. Dark mode also relaxes the border
from ink to `#4d3a22` and switches the shadow color to true black.

Product code uses **semantic tokens only** (`--primary`, `--border`,
`--muted-foreground`). Raw brand values (`--butter`, `--crock-red`) are reserved
for brand moments: the mark, hero highlights. Red is for large text, borders and
fills-with-cream-text — never small body copy.

## Type

Two faces, no third, nothing thinner than 400.

- **Alfa Slab One** (display) — wordmark, page titles, big numbers, dialog titles,
  card titles that are page-level moments. Loaded at 400 only, letter-spacing
  `0.01em`, line-height `1.08–1.1` on large sizes. Floor ≈ 1.25rem. Never body
  copy, never a small UI label.
- **Rubik** 400/500/600/700 (everything else). Big x-height, slightly rounded,
  legible at arm's length — chosen for cook mode.

One or two display moments per screen, maximum. Both fonts come from Google Fonts.

## Layout

Use the production components in `services/web/src/components/ui/` as the reference.
The standalone gallery exercises the same TSX with the production stylesheet.

- Document pages use `Page` for a single 16px gutter, then `Container`, `Stack`,
  `PageHeader` and `Section`. Keep `.page-wrap` for legacy standalone pages.
- Container widths are compact 448px, form 576px, settings 672px, reading 768px,
  detail 864px, page 1080px and fluid. `AutoGrid` wraps at 18rem per card.
- The fixed header publishes `--header-height`. The 16rem rail becomes a
  `min(85vw, 24rem)` drawer below 768px. The document scrolls on phones.
  At 768px and up each `PaneScroller` scrolls independently.
- In a `Pane`, put a collapsing `PaneHeader` before the single pinned header.
  Use `PaneTitleBar` for a title with wrapping actions and `Toolbar` for controls.
  Keep edge-to-edge lists flush and give their rows the inset.
- Measure the space left after navigation. Recipe `SplitView` shows the list
  or detail below 45rem, both from 45rem, and allows the collections rail
  from 60rem. Below 60rem use the sheet. The planner uses days below 768px
  of available width and a sheet below 1040px to reserve room for the week.
- Use `Cluster` for wrapping actions and `ActionBar` for form footers.
  Keep the last action above the home indicator when pinned.

### Rhythm and type

`--space-*` roles in order are inline 6px, related 8px, field 12px, inset 16px,
block 24px, section 32px and page 48px. Use the built-in spacing before adding
margins. Keep headings semantic regardless of visual size.

| Tailwind role | Size | Use |
| --- | --- | --- |
| `text-hero` | 40–60px | Marketing display |
| `text-page-title` | 30–36px | Document title |
| `text-pane-title` | 20–26px | Application title |
| `text-dialog-title` | 20px | Dialog base, larger sizes inherited |
| `text-section-title`, `text-item-title` | 18px, 16px | Rubik hierarchy |
| `text-body`, `text-ui`, `text-dense`, `text-caption` | 16px, 14px, 13px, 12px | Reading, controls, rows, captions |
| `text-cook-body` | 20–24px | Arm’s-length reading |

### Surfaces and states

Use a cream canvas and paper panels with dividing rules. Group settings with a
muted fill or `ListGroup` dividers. Reserve a raised card for a distinct object.
Choose `InteractiveCard` for a single button action and keep nested controls
outside it. Use pop-sm for compact objects, pop for raised controls, pop-md for
cards and floating surfaces, pop-lg for lifted or oversized objects.

Red marks primary actions. Butter marks selected segments, filters and tabs.
Selection persists independently of focus. Use `focus-control` for an exterior
outline and `focus-inset` in clipped groups. Preserve focus when clearing a
`SearchField`. Use `SegmentedControl` to change a setting and `Tabs` for
switching panels. `ResponsiveDialog` keeps one form mounted as it moves from a
centered dialog to a bottom sheet on narrow screens.

Use `EmptyState` page for a fresh start, inline for a local result, compact for
a picker. Explain the next useful action. Keep loading, failure, completed and
filtered states distinct. Use `LoadingState`, `ErrorState` and `StatusBanner`
when the change needs announcing, avoiding duplicate live regions.

## The control-height scale

**Every inline control shares one height scale**, so a badge, a button, an input
and a select at the same `size` line up pixel-for-pixel with no hand-tuning:

| `size` | Height | Where it's used |
| --- | --- | --- |
| `xs` | 24px | inline chips, table-row actions |
| `sm` | 28px | dense toolbars, member-row controls |
| `default` | 32px | the standard app density |
| `lg` | 36px | primary forms, mobile touch targets |
| `xl` | 48px | **cook mode** |
| `2xl` | 64px | **cook mode, full screen** |

On coarse pointers or below 768px, interactive xs, sm and default heights
rise to 44px and lg to 48px. Keep at least 8px between separate touch targets.
Static badges retain their compact size. The table describes pointer density.

## Cook mode: the extra-large tier

Cook mode is **full-screen, arm's-length UI operated with flour on your hands**. Every
primitive therefore carries an oversized tier now, so cook mode can be assembled
from the same system rather than a parallel one:

- **Button** — `xl` (48px) and `2xl` (64px), plus `icon-xl` / `icon-2xl`.
- **Checkbox / CheckboxRow** — `xl`: a 40px box in a 1.5rem row. Checklists are
  the highest-traffic interaction in the product, so `CheckboxRow` makes the
  entire row the hit target and strikes through when checked.
- **Radio / RadioCard / Switch** — `xl` (40px dot, 80×44px track).
- **Input / Select / Textarea** — `xl` / `2xl` on the shared scale.
- **Card** — `lg` / `xl` spacing steps (`xl` also bumps the title to 1.5rem and
  the shadow to 6px).
- **Accordion** — `size="xl"`, for stepping through recipe stages.
- **Toast** — `size="xl"`, bottom-center, legible from the counter.
- **Dialog** — `size="fullscreen"`: no scrim, no border, no radius, 3rem display
  title. That is the cook-mode shape.

Rules for the tier: minimum 44px hit target, body never below 1.25rem, high
contrast, and **no hover-dependent controls** — a phone propped against a toaster
has no hover.

## Corner radii

One knob: `--radius: 0.75rem`. Buttons and inputs `radius-lg` (12px); cards
`radius-xl` (16px); menu items `radius-sm` (8px); badges are fully pill
(`rounded-4xl`); step numbers and ingredient bullets are true circles. Small
buttons clamp with `min(var(--radius-md), 10–12px)` so the corner never eats the
control. Checkboxes tighten further at the small end — 3px at 16px, 4px at 20px,
6px at 28px — because a rounded 16px square reads as a radio button; at that size
the square corner *is* what separates check from choose.

## Borders

**2px solid ink** is the signature: buttons, cards, badges, inputs, menus, the
header's bottom edge, the footer's top edge, the nav rail's right edge, recipe
images. 1px is rare and deliberate — `Alert` and internal row dividers (which use
`border` at 60% opacity). There are no borderless surfaces except the tooltip.

## Shadows

Four steps, **zero blur, always ink** (`--shadow-hard`):
`pop-sm 2px` · `pop 3px` · `pop-md 4px` · `pop-lg 6px`. Cards sit at `pop-md`,
buttons rest at `pop`, menus at `pop-md`. There is **no inner shadow system, no
glow, no blurred shadow anywhere.** Elevation is communicated by offset distance
alone.

## Hover, press, focus, disabled

- **Hover (solid buttons):** translate `-2px, -2px` and grow the shadow to
  `pop-lg`. The sticker lifts off the page. `outline` also fills to `--accent`.
- **Press:** translate `+2px, +2px` and shrink to `pop-sm`. The sticker is pushed
  down. No color change, no scale.
- **Hover (flat things):** ghost buttons and menu items fill to `--muted` /
  `--accent` (butter-pale). No transform.
- **Hover (cards):** recipe cards translate `-2px` on Y only; the image inside
  scales to `1.03` over 300ms.
- **Focus:** 3px `--ring` ring at 2px offset, visible on everything. Inputs
  additionally gain a `pop` hard shadow — a focused field looks physically lifted.
- **Disabled:** `opacity: .5`, pointer-events off, and the shadow is *pinned* at
  `pop` so it can't lift.
- **Active nav item:** butter fill **plus** 2px ink border **plus** `pop-sm` — the
  most emphatic state in the system.

## Backgrounds

Flat cream. **No gradients, no imagery behind content, no textures, no noise.**
The only patterned surface is gingham, and gingham is **trim, not wallpaper**:
14px bands at the header's bottom edge and the footer's top edge, built from two
overlapping `repeating-linear-gradient`s in CSS — never an image. A full gingham
field is permitted only if content sits on `--paper` cards on top of it, and
never behind recipe content.

There are no protection gradients and no scrims over imagery: the system has no
text-on-photo pattern. Contrast comes from solid fills and ink borders.

## Transparency and blur

Almost never. Sanctioned uses, all of them:
`--muted` at 40–50% for footer/aside fills, `--destructive` at 10–30% for the
destructive badge, danger-zone border and invalid-field ring, `--warning` at
25% for the advisory-field ring, `border` at 60% for row dividers, and a
**2px backdrop-blur behind the dialog scrim only** (`supports-backdrop-filter`).
There is no glassmorphism, no frosted chrome, no translucent header.

## Imagery

Recipe photography is user/network content, warm and unfiltered — no duotone, no
grain overlay, no b&w treatment. Every image gets a 2px ink border and lives in a
4:3 box. When a record has no photo the app renders a `--muted` panel with the
Lucide `utensils-crossed` glyph at `size-10`/`size-14` — that fallback is part of
the design, not a gap. No stock illustration system exists.

## Animation

Small and mechanical. `100ms` for menus and tooltips, `150ms` dialogs and sheets,
`200ms` `linear` for nav chrome, `300ms` for the card image zoom, and one page
entrance: `.rise-in` — `opacity 0→1` with `translateY(10px→0)` over `500ms` on
`cubic-bezier(.16, 1, .3, 1)`. Menus and dialogs add a `zoom-in-95` +
`fade-in` and a 2px directional slide. No springs, no parallax, no scroll
animation, no loading skeleton shimmer beyond a 2s opacity pulse. Under
`prefers-reduced-motion` **everything** is reduced to `0.01ms`.

## Accessibility floor

WCAG A minimum, aiming AA. Focus visible everywhere. Keyboard operability,
labels/roles and touch targets are strict — no loose interpretation. Body text
stays high-contrast in both themes. Cook mode mandates ≥1.25rem body,
high contrast, and **no hover-dependent controls**.

## Don't

No blurred shadows, gradients or glass. No pure `#000`/`#FFF` in light mode. No
third typeface, no weights under 400. No Alfa Slab One in body copy or small
labels. No gingham where recipes render. No emoji. No raw brand hexes in product
code — semantic tokens only. Don't bypass the primitives with custom styled
markup.

---

# ICONOGRAPHY

**System: [Lucide](https://lucide.dev)**, via `lucide-react` in the app. That is
the only icon set, and it is used exclusively — there is no custom glyph set, no
icon font, no PNG icons, and no SVG sprite sheet in the repo.

- **Style:** outline only, 2px stroke, round caps and joins, `currentColor`. Never
  filled, never duotone, never coloured independently of its text.
- **Sizes:** `1rem` (16px) inline in buttons, menu items and nav rows;
  `0.75rem` (12px) in badges and `xs` buttons; `1.25rem` (20px) beside card
  titles; `2.5rem`/`3.5rem` (40/56px) for the empty-state `utensils-crossed`.
- **Placement:** always a sibling of the label inside the control, spaced by the
  control's own `gap` (4–8px). Leading icons are the norm; `external-link` is the
  one trailing icon, and it appears on *every* off-site link.
- **Decorative by default:** `aria-hidden="true"` unless the icon is the control's
  only content, in which case the control carries `aria-label`.

**Glyph vocabulary in use** (copy these rather than picking new ones):

| Concept | Lucide name |
| --- | --- |
| Home / household | `house` |
| Recipes | `book-open-text` |
| Collections | `folder-lock` |
| Shopping list | `shopping-basket` |
| Meal planner | `calendar-range` |
| Randomizer | `dices` |
| Cook mode / calories | `cooking-pot` |
| No-image fallback | `utensils-crossed` |
| Members | `users` · owner `crown` · promote `shield` · remove `user-minus` · invite `user-plus` |
| Invites | `mail` · none yet `mail-question` · link `link-2` |
| Time | `clock` · yield `users` |
| Edit / confirm / copy | `pencil` · `check` · `copy` |
| Destructive | `trash-2` · leave `log-out` |
| Nav mechanics | `panel-left` · `chevrons-up-down` · `chevron-right` · `arrow-left` · `x` |
| Theme | `sun` · `moon` · auto `sun-moon` |
| Off-site | `external-link` · settings `settings-2` · overview `compass` |
| Visibility | draft `cloud-off` · household only `house` · public `globe` |
| Visibility markers | edited for your household `pencil` · not yet saved to household `cloud-upload` |
| Unpublish (action) | `globe-off` |
| Source no longer reachable | `unlink` |
| Pending | `loader-2` (as `Spinner`) |

A recipe or a collection is a **draft** ("Draft — only in Buttery"), **household only**
("Household only") or **public** ("Public"). Each state has its own glyph and its
own words, so colour never carries it alone. The app draws all three with one
component, `VisibilityBadge` (or `VisibilityGlyph` in a list row); see
`components/core/Badge.prompt.md` for the markup to copy. The two markers sit
beside a state and never replace it.

The recipe form's main button names where the recipe goes, "Save to {household
name}", with "Save & publish publicly" as an `outline` button beside it. Editing
uses the same form with one button, "Save changes".

`eye-off` is retired as a state glyph, `lock` never carries the meaning, and
`folder-lock` is the Collections nav icon, not a privacy signal. Do not call a
recipe "private" or "unpublished", and never call any state encrypted. `unlink`
is about provenance, not visibility: the recipe's original web source is no
longer reachable.

**In this design system**, Lucide is loaded from CDN
(`https://unpkg.com/lucide@0.474.0/dist/umd/lucide.js`) and rendered through the
`Icon` helper in `ui_kits/shared/Chrome.jsx`. The only icon shipped as a real file
is the brand mark. **No icon was substituted** — Lucide is genuinely the source's
set. `Spinner` inlines the `loader-2` path so the primitive has no CDN dependency.

**Emoji and unicode:** no emoji, ever. The only non-icon glyphs used as UI are the
middot `·` as a metadata separator and `—` in prose.

## Logo & mark

Use the Sketch B and the thin Soft icon from the repository's
`docs/brand/buttery/`. See the logo sheet and the logo section in
`docs/BRAND.md`. The wrapped butter stick is a legacy illustration.

Keep the sideways Sketch B consistent. Feel free to reshape the puddle to
fit the placement or swap in A (Rounded), B (Rippled) or C (Compact).
The package uses C by default and provides matching files under melt-a/
and melt-b/. Variation is encouraged and optional. Reusing one melt across
the app is welcome. Use the Soft icon only for browser favicons. Use the full
Sketch B with its melt for Apple touch icons, PWA icons, shortcuts and
narrow headers. Regenerate assets with `pnpm brand:build`.

## Intentional additions

These have **no counterpart in the source yet** — they were authored at the user's
direction, ahead of the features that need them, so the whole suite shares one
visual grammar instead of being bolted on later. Each is neo-brutalised the same
way the vendored shadcn components are (2px border, hard shadow, sticker press):

| Addition | Why |
| --- | --- |
| `Checkbox` + `CheckboxRow` | Checklists are the product's core interaction (ingredients, shopping list, meal-plan claims). `CheckboxRow` encodes the row-as-hit-target + strike-through-when-done pattern, with a cook-mode `xl` step. |
| `Radio` + `RadioCard` | The invite form currently uses bare native radios; `RadioCard` is the pick-one pattern diets/portions/invite modes will need. |
| `Switch` | Household settings and cook-mode preferences ("keep the screen awake"). |
| `Textarea` | Recipe notes and the draft/importer flow. |
| `Select` | Promotes the invite form's inline-styled raw `<select>` into a primitive so it isn't re-styled per screen. `NativeSelect` is an alias. |
| `Accordion` | Recipe stages, shopping list grouped by aisle, FAQ prose. |
| `Toast` + `useToasts` | Reversible successes ("Invite link copied") that currently have no home. |
| `GinghamBand` | The source ships `.gingham` / `.gingham-band` as CSS utilities only; wrapping them makes the "trim, not wallpaper" rule enforceable rather than advisory. |

Sizes on all of the above sit on the shared control scale, and each has an
oversized step for cook mode — see "Cook mode: the extra-large tier".

## Still not built

No Tabs, Avatar, Table, Popover, Command/Combobox, Slider, Progress, Breadcrumb or
Pagination primitive exists. Those have no product driver yet; nothing was
invented for them. If you need one, `pnpm dlx shadcn@latest add <component>` in
the app and neo-brutalise it first.
