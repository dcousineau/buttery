# Buttery — Brand & Design Guide

Reference for anyone (human or agent) making design decisions in this app. Rough by
design; update it as decisions harden.

## What Buttery is

A social recipe app built on atproto. "Buttery" is the **noun**: a pantry, a room
where the good stuff is kept. Not the adjective. The app is your well-stocked
pantry of recipes, shared on the open web.

Shipped beyond the recipe box: meal planner, shopping list. Still planned:
private recipe collections, recipe randomizer. **Top priority: recipe display
while cooking.** Every
design decision defers to that — someone with flour on their hands, phone propped
against the toaster, squinting from a meter away.

## The aesthetic: neo-brutalism

The construction is **neo-brutalism** — 2px ink outlines on everything, flat
fills, hard un-blurred offset shadows, and controls that behave like physical
stickers. That is the name to use in docs, commits and design conversations.
(Earlier revisions of this file called it "the pop-art kit"; same rules, better
name.)

Two influences feed into it:

1. **Betty Crocker cookbooks** — red-and-white gingham, confident 1950s American
   kitchen graphics, the red spoon, heritage warmth.
2. **Gen-Z pop-art butter sticks** — flat bold color, thick ink outlines,
   sticker-like hard offset shadows, a butter stick drawn like it's the star of a
   poster.

The blend: _a 1950s grocery ad reprinted as a sticker pack._ Heritage shapes,
modern loudness, neo-brutalist construction.

## Palette

| Token           | Light     | Dark ("toasted") | Use                                                          |
| --------------- | --------- | ---------------- | ------------------------------------------------------------ |
| `--butter`      | `#FFD84D` | `#FFD84D`        | The star. Butter stick fill, highlights, active states       |
| `--butter-pale` | `#FFE9A0` | `#3D2B10`        | Butter top-face, soft fills, hover tints                     |
| `--crock-red`   | `#E2231A` | `#FF6242`        | Betty Crocker red. Primary actions, gingham, links           |
| `--ink`         | `#2A1E12` | `#FFF4DA`        | Text + outlines. Brown-black, never pure black in light mode |
| `--cream`       | `#FFF6E3` | `#1C1106`        | Page background                                              |
| `--paper`       | `#FFFDF4` | `#2A1B0C`        | Card / surface background                                    |

Dark mode is "toasted": butter and red glow against deep brown-black, like butter
on dark toast. Butter yellow stays identical across themes — it's the brand
constant. **Light butter mode is the default**; toasted is opt-in via the theme
toggle (and `auto` follows the OS).

## Typography

- **Display: Alfa Slab One**. Wordmark, page titles, dialog titles, big numbers.
  Loud, chunky, vintage-poster. Use sparingly — one or two display moments per
  screen, never body copy, never below ~1.25rem.
- **Body/UI: Rubik** (400/500/600/700). Everything else. Slightly rounded, big
  x-height, stays legible at cooking-mode sizes.
- No third face. Data/captions are Rubik at smaller sizes with `600` weight.
- Both are OFL faces from Google Fonts, but **self-hosted** — the app and the
  docs site serve them from their own `/fonts/`, and the OG renderer carries its
  own TrueType copies. Nothing fetches type from a CDN at runtime. Refresh them
  with `scripts/update-fonts.sh`; the generated CSS and `.woff2` are not
  hand-edited.

## Design system: shadcn/ui (Base UI primitives, `base-nova` style)

The component library is shadcn — components are vendored source in
`src/components/ui/` and are **ours to edit**. The neo-brutalist construction
lives inside those files; app code composes primitives and never re-implements
them.

Rules for app code:

- Use `Button`, `Card`, `Badge`, `Input`, `Select`, `Textarea`, `Checkbox`,
  `RadioGroup`, `Switch`, `Field`, `Accordion`, `Toast`, `Sidebar`, `Sheet`, etc.
  — never hand-rolled styled divs for things a primitive covers.
- Use **semantic tokens only** (`bg-primary`, `text-muted-foreground`,
  `border-border`); never raw brand hexes or `bg-[var(--butter)]` in app code.
  Brand colors are exposed as `bg-butter` / `bg-butter-pale` / `bg-butter-deep`
  for rare brand moments (the mascot, hero highlights).
- `className` on a primitive is for layout (margin, width, grid) — not for
  overriding its colors/typography. Landing-page `FeatureCard` highlight
  (`bg-secondary`) is the sanctioned exception.
- New primitives: `pnpm dlx shadcn@latest add <component>`, then neo-brutalise it
  (border-2, hard shadow, sticker physics) to match the kit before use.

### Semantic token mapping (defined in `src/styles.css`)

| shadcn token                 | Light                 | Dark                 | Meaning                             |
| ---------------------------- | --------------------- | -------------------- | ----------------------------------- |
| `background` / `foreground`  | cream / ink           | toast / cream-text   | page                                |
| `card`, `popover`            | paper                 | dark paper           | surfaces                            |
| `primary`                    | crocker red           | lifted red `#FF6242` | actions, links                      |
| `secondary`                  | butter                | butter               | brand accent actions, active states |
| `muted` / `muted-foreground` | deep cream / soft ink | deep brown / tan     | de-emphasis                         |
| `accent`                     | butter-pale           | `#3D2B10`            | hovers                              |
| `destructive`                | `#C21807`             | `#FF6242`            | dangerous actions, blocking errors  |
| `warning`                    | toffee `#9A6400`      | butter               | advisory form state (see below)     |
| `border`, `input`            | **ink**               | cream-text           | outlines everywhere                 |
| `ring`                       | red                   | butter               | focus                               |
| `sidebar-accent`             | butter                | butter               | active nav item                     |

Dark mode keys off the `.dark` class on `<html>` (set by the theme init script +
ThemeToggle) via `@custom-variant dark`.

### The neo-brutalist kit (signature construction)

Built into the ui components; shadow utilities registered in `@theme`:

- **2px solid `border-border` (ink)** on buttons, cards, badges, inputs, menus,
  checkboxes, radios, switches, accordion items, toasts.
- **Hard offset shadows, never blurred**: `shadow-pop-sm` (2px) / `shadow-pop`
  (3px) / `shadow-pop-md` (4px) / `shadow-pop-lg` (6px), all `var(--shadow-hard)`.
- **Sticker physics** (solid Button variants): hover translate `-2px,-2px` +
  shadow grows to `pop-lg`; press translate `2px,2px` + shadow shrinks to
  `pop-sm`. Ghost/link variants stay flat. Checkboxes, radios and rows get the
  press half only (`active:translate-[1px]`, shadow to none).
- Flat fills only. No gradients, no glassmorphism, no backdrop-blur — the single
  exception is the 2px blur behind the dialog scrim.

Button variant map: `default` = red (primary CTA), `secondary` = butter,
`outline` = paper w/ ink border, `ghost`/`link` = flat, `destructive` = dark red
fill.

A button that is doing what it was pressed for takes `pending`, not `disabled`. It
looks disabled and refuses a second press, but keeps keyboard focus, which a browser
takes away from a disabled button. It also says its new label ("Creating…") to screen
readers. `disabled` is for a button that cannot be used yet.

Brand utilities in `src/styles.css`: `.display-title`, `.page-wrap`, `.gingham`,
`.gingham-band`, `.rise-in`.

### One control-height scale (non-negotiable)

At desktop pointer density, every inline control — `Button`, `Badge`, `Input`, `Select`, `Textarea` — takes the
same `size` prop and resolves to the same height. Never set a control height by
hand; pick a size.

| `size`    | Height | Tailwind | Where                               |
| --------- | ------ | -------- | ----------------------------------- |
| `xs`      | 24px   | `h-6`    | inline chips, row actions           |
| `sm`      | 28px   | `h-7`    | dense toolbars, member-row controls |
| `default` | 32px   | `h-8`    | standard app density                |
| `lg`      | 36px   | `h-9`    | primary forms, mobile touch targets |
| `xl`      | 48px   | `h-12`   | **cook mode**                       |
| `2xl`     | 64px   | `h-16`   | **cook mode, full screen**          |

This deliberately harmonises what used to be a 32px button sitting next to a 36px
input. `Badge`'s default is now 32px so it aligns with a default button; the old
24px chip is `size="xs"`.

On coarse pointers or below 768px, interactive xs, sm and default heights
rise to 44px and lg to 48px. Keep at least 8px between separate touch targets.
Static badges retain their compact size. The table describes pointer density.

### Cook mode: the extra-large tier

Cook mode is
**full-screen, arm's-length UI operated with flour on your hands**. Every primitive
already carries an oversized tier so cook mode is assembled from this system
rather than a parallel one:

- `Button` — `xl` / `2xl`, plus `icon-xl` / `icon-2xl`.
- `Checkbox` / `CheckboxRow` — `xl`: 40px box in a 1.5rem row.
- `Radio` / `RadioCard` / `Switch` — `xl` (40px dot, 80×44px track).
- `Input` / `Select` / `Textarea` — `xl` / `2xl`.
- `Card` — `lg` / `xl` spacing steps (`xl` bumps the title to 1.5rem, shadow to 6px).
- `Accordion` — `size="xl"`, for stepping through recipe stages.
- `Toast` — `size="xl"`, bottom-center.
- `Dialog` — `size="fullscreen"`: no scrim, no border, no radius, 3rem display title.

Tier rules: minimum 44px hit target, body never below 1.25rem, high contrast, and
**no hover-dependent controls** — a phone propped against a toaster has no hover.

### Checklists are a first-class pattern

Ingredients, shopping lists and meal-plan claims are the highest-traffic
interaction in the product. `CheckboxRow` encodes the pattern: the **entire row is
the hit target**, and a checked row **strikes through and drops its shadow** so
remaining work stands proud of done work. Use `Checkbox` bare only inside a form
field. `indeterminate` is for a partially-checked group (a recipe, a store aisle).

Small checkbox radii are tighter than the global radius scale on purpose — 3px at
16px, 4px at 20px, 6px at 28px, 8px at 40px — because a rounded 16px square reads
as a radio button. At small sizes the square corner _is_ what separates check from
choose.

### Icons and suggestions in a text field

- `InputWithIcon` puts a decorative leading icon inside an `Input` at any `size`. The
  border, focus ring and states are the input's own and go round the icon too. Never
  pad an input by hand to make room for one.
- `Autocomplete` is free text with suggestions: whatever was typed counts, and picking
  a suggestion fills the field without submitting. Options are at least 44px tall.

### Form fields have three states, not two

`aria-invalid` is **red and blocking**: the form will refuse this. `data-warning="true"`
is **amber and advisory**: worth a look, and fine to ignore. Everything else is neutral.
`Input`, `Textarea` and `Select` all key off both attributes, invalid always wins, and
`FieldWarning` is the matching message (⚠︎, `--warning`, no `role="alert"` — a note in
the margin doesn't get to interrupt).

Reach for warning whenever the app is guessing on the user's behalf: an ingredient with
no readable amount, a step that mentions a time we couldn't parse. Those recipes save
perfectly well. Painting them red teaches people that red means nothing.

Warning copy is **≤10 words**, names the upside rather than the mistake, and says the
fix is optional — "No amount read — optional, but “2 tbsp” helps lists." Light mode uses
a deep toffee `#9A6400` rather than butter, because butter on cream is ~1.6:1 and a
warning you cannot see is worse than no warning; dark mode gets the brand butter, which
clears 12:1 on toast.

## Gingham rules

Gingham is **trim, not wallpaper**. Thin bands (header bottom edge, footer
tablecloth strip, section dividers). Cream stays dominant so recipe content
breathes. Built in CSS (`.gingham` — two overlapping repeating gradients), never
an image. If a future screen wants a full tablecloth moment (e.g. empty states),
content sits on `--paper` cards on top of it.

## Logo and icon

![Buttery logo sheet with the Sketch B, Soft icon and three interchangeable melts](brand/buttery/logo-sheet.svg)

**Keep the Sketch B. Play with the melt.** The sideways pat of butter, open
dimples and Alfa Slab One wordmark with its red period give Buttery its identity.
The puddle underneath can change. We encourage contributors to reshape it to
fit a particular space. Move the puddle highlights and shadow with its edge.

Reusing one melt everywhere is equally welcome. The app can pick one and keep
it. Contributors and agents can freely swap melts between uses without having
to invent a new one or rotate them at runtime.

| Melt        | SVGs                                                                 |
| ----------- | -------------------------------------------------------------------- |
| A · Rounded | [Wide, soft lobes](brand/buttery/melt-a/)                            |
| B · Rippled | [An extra ripple on the right](brand/buttery/melt-b/)                |
| C · Compact | [Close to the pat, the default in the asset package](brand/buttery/) |

Each set contains `mark.svg`, `hero.svg`, `menu.svg` and `banner.svg` with
matching `-toasted.svg` versions. Reserve the [Soft icon](brand/buttery/icon.svg)
for browser favicons only. Keep its gold dimples and thin solid ink sides.
Use the full Sketch B with its puddle for Apple touch icons, PWA icons,
shortcuts and narrow headers. The app uses the Compact melt.

Run `pnpm brand:build` from the workspace root after changing the
[logo package](brand/buttery/index.html). Commit the regenerated web and docs
assets together. Apple icons use opaque cream squares with room for system
corner rounding. Maskable icons leave extra room around the whole puddle.

## Iconography

**Lucide only**, via `lucide-react`. The one exception is `ui/atmosphere-icon.tsx`,
the mark for an Atmosphere account or a Groups handle. No other custom glyph set,
no icon font, no PNG icons, no sprite sheet.

- Outline only, 2px stroke, round caps/joins, `currentColor`. Never filled.
- Sizes: 16px inline in buttons/menus/nav; 12px in badges and `xs` buttons; 20px
  beside card titles; 40/56px for the empty-state `utensils-crossed`.
- Leading icons are the norm. `external-link` is the one trailing icon, and it
  appears on **every** off-site link.
- `aria-hidden="true"` unless the icon is the control's only content, in which
  case the control carries `aria-label`.

Established glyph vocabulary — reuse rather than picking new ones: `house`,
`book-open-text`, `folder-lock`, `shopping-basket`, `calendar-range`, `dices`,
`cooking-pot`, `utensils-crossed`, `users`, `crown`, `shield`, `user-minus`,
`user-plus`, `mail`, `mail-question`, `link-2`, `clock`, `pencil`, `check`, `copy`,
`trash-2`, `log-out`, `panel-left`, `chevrons-up-down`, `chevron-right`,
`chevron-up`, `chevron-down`, `arrow-left`, `x`, `sun`, `moon`, `sun-moon`,
`external-link`, `settings-2`, `compass`, `loader-2`, `globe`, `globe-off`,
`cloud-off`, `cloud-upload`, `unlink`, `refresh-cw`.

### Draft, household only, public

A recipe or a collection is in exactly one of three states, and each has one glyph
and one label:

| State     | Glyph       | Label                   | Who can read it                                    |
| --------- | ----------- | ----------------------- | -------------------------------------------------- |
| Draft     | `cloud-off` | Draft — only in Buttery | The household, through Buttery only                |
| Household | `house`     | Household only          | The household, through any app a member authorises |
| Public    | `globe`     | Public                  | Everyone                                           |

Two markers sit beside a state and never replace it: `pencil` "Edited for your
household" and `cloud-upload` "Not yet saved to household".

- Always draw them with `ui/visibility-badge.tsx`: `VisibilityBadge` (pill with
  words) or `VisibilityGlyph` (12px, in a list row, with an accessible name).
  Never hand-roll the pill, and never let colour alone say which state it is.
- `eye-off` is retired as a state glyph. `lock` never carried the meaning, and
  `folder-lock` is the Collections nav icon. `house` is still Home in the nav; in
  a badge or a row it means household only.
- A collection shows its glyph in the tree and its pill in the edit dialog. Being
  public is a second copy on one member's PDS: the household keeps its own.
- `globe-off` is an action, "Unpublish", not a state.
- The pill is also the way to the next state: a draft offers "Save to household",
  household only offers "Make public". A draft in a household with no account of
  its own has nowhere else to go, so it offers "Make public".
- Where a recipe is written, the main button names where it goes, "Save to
  {household name}", and "Save & publish publicly" sits beside it as an `outline`
  button. The same form edits a recipe, with "Save changes" alone.
- A change that is saved but waiting on the household's account says so once, in a
  sticky toast. It is never shown as a failure: nothing was lost.
- Say "draft", "household only" and "public". Do not call a recipe "private" or
  "unpublished", and never describe any of the three as encrypted: they are
  access-controlled, which is a different promise.
- `unlink` is about provenance, not visibility: the recipe's original web source
  is no longer reachable.

**No emoji, ever.** The only non-icon glyphs used as UI are `·` as a metadata
separator and `—` in prose.

## Voice & copy

### Tone: crisp, practical kitchen companion

- **Warm, direct, and dry-witted.** Write like a capable friend in the kitchen, not a marketing department or an essayist. Short sentences, concrete nouns, zero fluff.
- **You / your** for the reader; "we" almost never appears. When the product speaks about itself, name it ("Buttery reads your recipes") rather than hiding behind "our platform".
- **Sentence case everywhere** — headings, buttons, labels, badges. No Title Case.
- **Buttons say what they do:** "Sign in with Atmosphere", "Save recipe", not "Get started" or "Submit". Pending states use a present-progressive verb with a single ellipsis character: "Fetching…", "Redirecting…".
- **Dialog titles are questions ending in `?`**; confirm labels restate the verb ("Leave", "Delete household"), never "OK" or "Yes".
- **Real typography:** curly apostrophes and quotes, `·` middots for metadata separators, `…` ellipses, and spaced em dashes (`—`) when a dash is genuinely the clearest mark.
- **Say Atmosphere to people:** "your Atmosphere account", "Atmosphere handle", "account host", "on the Atmosphere". Keep `atproto` (always lowercase) for code and for text about the protocol itself. `Bluesky` is capitalised.
- **Explain the account** by linking to <https://atmosphereaccount.com/>, with `AtmosphereAccountLink`.
- **Be direct about where recipes live:** users own them in their own account. State it plainly without manifesto rhetoric.
- **Tagline territory:** the noun definition (**but·ter·y** _(noun)_ — a pantry; a room where the good stuff is kept). Butter puns are capped at **one per screen**.
- **Empty and unbuilt states:** explain what goes here and how to start in one or two plain sentences. Unbuilt features stay visible in the nav with a `soon` chip.

### Anti-patterns (no "Claudisms")

Avoid LLM-default prose habits across both UI copy and documentation:

- **No negative-parallelism ("It's not X — it's Y") drama.** Don't define things by what they aren't ("This isn't a separate document, it's the markup itself", "Waiting isn't a chore — it's the easiest way in", "That's not a limitation, it's the point"). Just state what the thing is and what it does.
- **No throat-clearing or self-important wind-ups.** Cut phrases like "The single most useful thing to know", "The tension worth naming", "Here is the point that confuses people most", "The whole argument", or "The whole point." Start with the substance.
- **Don't over-explain mechanics in helper copy.** Users don't need a paragraph on soft-deletes, database history, or why two buttons are separated. Tell them the outcome in one crisp sentence: what happens to their recipe, list, or household.
- **Don't force pantry/kitchen metaphors where plain words are clearer.** "Pantry" is `/household` and "recipe box" is your saved recipes. Don't stretch the metaphor into "half-full pantries", "stealing from the network", or "stocking the shelves" when "recipes" or "import" is clearer.
- **Easy on the em dashes.** A spaced em dash is fine when joining a short aside, but don't chain them into every sentence as a substitute for periods, colons, or parentheses.

### Docs voice (`services/docs`)

- **Pragmatic field guide.** Keep the historical context, standards lineage, and real-world wire caveats, but write them as clear, grounded technical prose rather than a magazine essay.
- **Lead with the facts.** Tables, examples, and concrete behavior come first; commentary earns its keep only when it saves someone a debugging session.

### Tone: crisp, practical kitchen companion

- **Short sentences, concrete nouns, zero fluff.** Lead with what the feature or
  control does for the cook right now.
- **Dry warmth over chatty filler.** One well-placed wry line is plenty; don't
  stack folksy metaphors in the same paragraph.
- **Outcome-first helper & dialog copy.** In empty states, tooltips, and confirm
  dialogs, state the user-visible outcome in one or two crisp sentences. Never
  lecture the user on database internals, soft-deletes, or why two database
  tables can't be merged.

### Anti-patterns (no "Claudisms")

- **No negative-parallelism wind-ups.** Never write _"It's not X — it's Y"_,
  _"That's not a limitation, it's the point"_, _"The tension worth naming"_, or
  dramatic one-word/two-word sentence fragments (_"The whole point."_, _"Both do
  the same thing."_). State what the thing _is_ directly.
- **No over-explaining.** Don't narrate what a button isn't before saying what it
  is (_"It doesn't install and it isn't a link to click here — click and drag it"_
  → _"Drag this button to your bookmarks bar"_).
- **No forced kitchen metaphors where plain words are clearer.** Use _pantry_ and
  _recipe box_ as established product nouns, not as an excuse to call every empty
  state _"half-full pantries"_ or network recipes _"things worth stealing"_.
- **No repetitive disclaimers.** Say a caveat once, clearly, in the section that
  owns it.

### Docs voice (`services/docs`)

- **Pragmatic field guide.** Keep the historical context, standards lineage, and
  real-world wire caveats (where live records diverge from published schemas),
  but cut the essayistic throat-clearing and rhetorical drama.
- Open each page with what the standard or lexicon is and how Buttery uses it.
  Prefer tables and concrete examples over long transitions.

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

| Tailwind role                                        | Size                   | Use                                 |
| ---------------------------------------------------- | ---------------------- | ----------------------------------- |
| `text-hero`                                          | 40–60px                | Marketing display                   |
| `text-page-title`                                    | 30–36px                | Document title                      |
| `text-pane-title`                                    | 20–26px                | Application title                   |
| `text-dialog-title`                                  | 20px                   | Dialog base, larger sizes inherited |
| `text-section-title`, `text-item-title`              | 18px, 16px             | Rubik hierarchy                     |
| `text-body`, `text-ui`, `text-dense`, `text-caption` | 16px, 14px, 13px, 12px | Reading, controls, rows, captions   |
| `text-cook-body`                                     | 20–24px                | Arm’s-length reading                |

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

## Motion

Small and mechanical. 100ms menus/tooltips · 150ms dialogs/sheets · 200ms `linear`
nav chrome · 300ms recipe-card image zoom · 500ms `.rise-in`
(`cubic-bezier(.16,1,.3,1)`) as the one page entrance. No springs, no parallax, no
scroll animation. `prefers-reduced-motion` kills all of it.

## Accessibility floor (non-negotiable)

- **WCAG A minimum, aim for AA** (per AGENTS.md). AA color-contrast rules may be
  loosely interpreted — no strict ratio enforcement, but decisions lean toward AA,
  never away.
- Focus visible everywhere: 3px `--ring` outline, 2px offset. Inputs additionally
  gain a hard `pop` shadow on focus.
- `prefers-reduced-motion`: disable decorative movement and animations, preserve positioning transforms.
- Body text stays high-contrast in both themes (ink-on-cream, cream-on-toast); red
  is for large text/borders/fills with cream text, not small body text.
- Keyboard operability, labels/roles, and touch targets are strict-AA territory —
  no loose interpretation there.
- Focus is never lost. When a row is removed along with its button, focus goes to the
  heading of its list; when a form closes in place, to the button that opened it.
- News with no words of its own on screen ("Copied", a removed row) goes through
  `announce()` in `src/lib/announce.ts`. Errors stay `role="alert"`, named by the
  field's `aria-describedby`.
- Cooking mode: min 1.25rem body, high contrast, no hover-dependent controls.

## Don't

- No blurred shadows, gradients, or glass effects (dialog scrim blur excepted).
- No pure `#000`/`#FFF` in light mode — everything warm.
- No third typeface, no thin font weights (<400).
- Don't put Alfa Slab One in body copy or small UI labels.
- Don't add gingham to content areas where recipes render.
- No emoji.
- Don't hand-set a control height — pick a `size`.
- Don't bypass the shadcn primitives with custom styled markup, and don't use raw
  brand hexes in app code — semantic tokens only.
