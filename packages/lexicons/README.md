# @buttery/lexicons

atproto lexicon schemas for buttery, plus the TypeScript generated from them via
[`@atproto/lex`](https://www.npmjs.com/package/@atproto/lex).

- **Source of truth (committed):** `lexicons/*.json` schema documents,
  `lexicons.json` manifest + resolutions, and `lexicons/PATCHES.md` (diffs from
  the on-network lexicons — see that file).
- **Ours:** `recipes.buttery.household` (space type), `recipes.buttery.savedRecipe`
  and `recipes.buttery.collection`. Not published to the network yet.
- **Vendored:** `exchange.recipe.*`, `org.atgrp.*` and the few `app.bsky.*` /
  `com.atproto.*` documents they refer to. `PATCHES.md` says where each came from.
- **Generated (gitignored):** `src/generated/` — regenerate with `pnpm build`.

Consumers import generated modules by subpath, e.g.

```ts
import recipe from "@buttery/lexicons/exchange/recipe/recipe";
```

Two hand-written modules sit beside the generated code:

- `@buttery/lexicons/household` — the household space's NSIDs, and
  `householdSpaceRef(groupDid)`.
- `@buttery/lexicons/validate` — `validateSavedRecipe` and
  `validateHouseholdCollection`. The group host does not check these records, so
  call one of these before every write to a household space.

`@atproto/lex` is a runtime dependency: generated modules import the schema
util `l` from it.

## Scripts

- `pnpm build` — regenerate `src/generated/` from the JSON lexicons.
- `pnpm test` — validator rules, and a check that `savedRecipe#recipe` still
  matches `exchange.recipe.recipe`. Needs a build first.
- `pnpm lex:install` — fetch/update lexicon documents + resolutions in
  `lexicons.json`.
