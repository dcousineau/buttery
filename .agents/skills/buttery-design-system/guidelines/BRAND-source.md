# Buttery — Brand & Design Guide

Reference for anyone (human or agent) making design decisions in this app. Rough by
design; update it as decisions harden.

## What Buttery is

A social recipe app built on atproto. "Buttery" is the **noun**: a pantry, a room where
the good stuff is kept. Not the adjective. The app is your well-stocked pantry of
recipes, shared on the open web.

Planned features: private recipe collections, shopping list generator, meal planner,
recipe randomizer. **Top priority: recipe display while cooking.** Every design decision
defers to that — someone with flour on their hands, phone propped against the toaster,
squinting from a meter away.

## The two inspirations

1. **Betty Crocker cookbooks** — red-and-white gingham, confident 1950s American kitchen
   graphics, the red spoon, heritage warmth.
2. **Gen-Z pop-art butter sticks** — flat bold color, thick ink outlines, sticker-like
   hard offset shadows, a butter stick drawn like it's the star of a poster.

The blend: _a 1950s grocery ad reprinted as a sticker pack._ Heritage shapes, modern
loudness.

## Palette

| Token           | Light     | Dark ("toasted") | Use                                                                  |
| --------------- | --------- | ---------------- | -------------------------------------------------------------------- |
| `--butter`      | `#FFD84D` | `#FFD84D`        | The star. Butter stick fill, highlights, active states               |
| `--butter-pale` | `#FFE9A0` | `#3D2B10`        | Butter top-face, soft fills, hover tints                             |
| `--crock-red`   | `#E2231A` | `#FF6242`        | Betty Crocker red. Primary actions, gingham, links                   |
| `--ink`         | `#2A1E12` | `#FFF4DA`        | Text + pop-art outlines. Brown-black, never pure black in light mode |
| `--cream`       | `#FFF6E3` | `#1C1106`        | Page background                                                      |
| `--paper`       | `#FFFDF4` | `#2A1B0C`        | Card / surface background                                            |

Dark mode is "toasted": butter and red glow against deep brown-black, like butter on
dark toast. Butter yellow stays identical across themes — it's the brand constant.

## Typography

- **Display: Alfa Slab One** (Google Fonts). Wordmark, page titles, big numbers. Loud,
  chunky, vintage-poster. Use sparingly — one or two display moments per screen, never
  body copy, never below ~1.25rem.
- **Body/UI: Rubik** (Google Fonts, 400/500/600/700). Everything else. Slightly rounded,
  big x-height, stays legible at cooking-mode sizes.
- No third face. Data/captions are Rubik at smaller sizes with `600` weight.

## Design system: shadcn/ui (Base UI primitives, `base-nova` style)

The component library is shadcn — components are vendored source in
`src/components/ui/` and are **ours to edit**. The pop-art construction lives inside
those files; app code composes primitives and never re-implements them.

Rules for app code:

- Use `Button`, `Card`, `Badge`, `Input`, `Field`, `Sidebar`, `Sheet`, etc. — never
  hand-rolled styled divs for things a primitive covers.
- Use **semantic tokens only** (`bg-primary`, `text-muted-foreground`, `border-border`);
  never raw brand hexes or `bg-[var(--butter)]` in app code. Brand colors are exposed as
  `bg-butter` / `bg-butter-pale` / `bg-butter-deep` for rare brand moments (the mascot,
  hero highlights).
- `className` on a primitive is for layout (margin, width, grid) — not for overriding
  its colors/typography. Landing-page `FeatureCard` highlight (`bg-secondary`) is the
  sanctioned exception.
- New primitives: `pnpm dlx shadcn@latest add <component>`, then pop-art-ify it
  (border-2, hard shadow) to match the kit before use.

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
| `border`, `input`            | **ink**               | cream-text           | pop-art outlines everywhere         |
| `ring`                       | red                   | butter               | focus                               |
| `sidebar-accent`             | butter                | butter               | active nav item                     |

Dark mode keys off the `.dark` class on `<html>` (set by the theme init script +
ThemeToggle) via `@custom-variant dark`.

### The pop-art kit (signature construction)

Built into the ui components; shadow utilities registered in `@theme`:

- **2px solid `border-border` (ink)** on buttons, cards, badges, inputs, menus.
- **Hard offset shadows, never blurred**: `shadow-pop-sm` (2px) / `shadow-pop` (3px) /
  `shadow-pop-md` (4px) / `shadow-pop-lg` (6px), all `var(--shadow-hard)`.
- **Sticker physics** (solid Button variants): hover translate `-2px,-2px` + shadow
  grows to `pop-lg`; press translate `2px,2px` + shadow shrinks to `pop-sm`.
  Ghost/link variants stay flat.
- Flat fills only. No gradients, no glassmorphism, no backdrop-blur.

Button variant map: `default` = red (primary CTA), `secondary` = butter,
`outline` = paper w/ ink border, `ghost`/`link` = flat, `destructive` = dark red fill.

Brand utilities still in `src/styles.css`: `.display-title`, `.page-wrap`, `.gingham`,
`.gingham-band`, `.rise-in`.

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

Gingham is **trim, not wallpaper**. Thin bands (header bottom edge, footer tablecloth
strip, section dividers). Cream stays dominant so recipe content breathes. Built in CSS
(`.gingham` — two overlapping repeating gradients), never an image. If a future screen
wants a full tablecloth moment (e.g. empty states), content sits on `--paper` cards on
top of it.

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

## Voice & copy

### Tone: crisp, practical kitchen companion

- **Warm, direct, and dry-witted.** Write like a capable friend in the kitchen, not a marketing department or an essayist. Short sentences, concrete nouns, zero fluff.
- **You / your** for the reader; "we" almost never appears. When the product speaks about itself, name it ("Buttery reads your recipes") rather than hiding behind "our platform".
- **Sentence case everywhere** — headings, buttons, labels, badges. No Title Case.
- **Buttons say what they do:** "Sign in with atproto", "Save recipe", not "Get started" or "Submit". Pending states use a present-progressive verb with a single ellipsis character: "Fetching…", "Redirecting…".
- **Dialog titles are questions ending in `?`**; confirm labels restate the verb ("Leave", "Delete household"), never "OK" or "Yes".
- **Real typography:** curly apostrophes and quotes, `·` middots for metadata separators, `…` ellipses, and spaced em dashes (` — `) when a dash is genuinely the clearest mark.
- **Casing rules:** `atproto` is always lowercase. `Bluesky` is capitalised.
- **Be direct about atproto:** users own their recipes on their own PDS. State it plainly without manifesto rhetoric.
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

## Layout

- Logged-in app: **top bar** (brand + auth state + theme toggle) and **left nav rail**
  (desktop ≥1024px) / slide-in drawer (mobile). Nav lists features; unbuilt ones show a
  "soon" chip and are non-interactive.
- Home (`/`) is a marketing-ish landing while logged out; still shows the shell.
- Content column: `min(1080px, 100% - 2rem)`.

## Accessibility floor (non-negotiable)

- **WCAG A minimum, aim for AA** (per AGENTS.md). AA color-contrast rules may be loosely
  interpreted — no strict ratio enforcement, but decisions lean toward AA, never away.
- Focus visible everywhere: 3px `--ring` outline, 2px offset.
- `prefers-reduced-motion`: all transforms/animations off.
- Body text stays high-contrast in both themes (ink-on-cream, cream-on-toast); red is for
  large text/borders/fills with cream text, not small body text.
- Keyboard operability, labels/roles, and touch targets are strict-AA territory — no
  loose interpretation there.
- Cooking mode (future): min 1.25rem body, high contrast, no hover-dependent controls.

## Don't

- No blurred shadows, gradients, or glass effects.
- No pure `#000`/`#FFF` in light mode — everything warm.
- No third typeface, no thin font weights (<400).
- Don't put Alfa Slab One in body copy or small UI labels.
- Don't add gingham to content areas where recipes render.
- Don't bypass the shadcn primitives with custom styled markup, and don't use raw
  brand hexes in app code — semantic tokens only.
