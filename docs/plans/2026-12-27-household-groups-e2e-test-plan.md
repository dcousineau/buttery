# Household groups: end-to-end test plan

Branch `feat/household-groups-spaces`. Local stack only. Results go in
`docs/plans/results/2026-12-27-household-groups-e2e-results.md`.

## What is under test

Every household is now an Atmosphere Group on Buttery's group host, with its
recipe box and collections in a household space. Two ways in:

1. **New household** — must create the group, with a Groups handle the person picks.
2. **Old household** — has no group yet; an owner converts it from household settings
   (or an operator runs the migration script).

## How it runs

- Real browser (Chromium through Playwright) against `http://127.0.0.1:3000`, the
  local account server, and the real group host in Docker. Nothing is mocked except
  the handle type-ahead service, which the shared helper blocks.
- Each check reads three places: the screen, Buttery's database, and the group host.
- Three tracks run at once. Each has its own pair of local accounts, so no two
  tracks share a sign-in:

  | Track                        | Accounts                      | Script                  |
  | ---------------------------- | ----------------------------- | ----------------------- |
  | A. New households            | `chef.test`, `sous.test`      | `e2e-new-household.mjs` |
  | B. Converting old households | `baker.test`, `grill.test`    | `e2e-convert-deep.mjs`  |
  | C. Accessibility             | `pastry.test`, `saucier.test` | `e2e-a11y.mjs`          |

  Pick the pair with `E2E_OWNER=<name> E2E_MEMBER=<name>`.

- Accessibility: `axe()` in `e2e-household-lib.mjs` (axe-core, WCAG 2.1 A and AA
  rules), plus keyboard-only walks. Target is WCAG A, leaning AA.

## Track A: a new household gets its group

| #   | Case                                                  | Must hold                                                                                                                                            |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | First sign-in, onboarding creates the first household | Group exists on the host; `household.group_did` and `group_handle` set; creator is owner on the host; household space exists                         |
| A2  | Handle preview                                        | A handle is suggested from the name before the person types one; it is a valid label; it changes with the name until the person edits it, then stays |
| A3  | Handle rules                                          | Upper case, spaces, symbols, leading or trailing hyphen, over 63 characters, empty: each is refused with a clear message and no group is made        |
| A4  | Handle taken or reserved                              | A handle another household holds, and a reserved one, are refused before submit and at submit                                                        |
| A5  | No household without a group                          | Every refusal or failure leaves no household row and no half-made group; the form keeps what was typed                                               |
| A6  | Double submit, reload, back                           | One household and one group, never two                                                                                                               |
| A7  | Second household for the same person                  | Its own group, handle and space; switching households shows the right box                                                                            |
| A8  | Settings shows the group                              | The Groups handle, the note that it can be changed in a later update, and the link to atmospheregroups.org; non-owners see it read-only              |
| A9  | Invite and join                                       | Second person joins; they are a member on the host; they see the box; a recipe either saves reaches the space                                        |
| A10 | Roles, leave, remove                                  | Role change, leaving, and removal each show on the host; a removed person loses the box                                                              |
| A11 | Rename and delete                                     | Rename keeps the handle; delete follows the built behaviour and leaves no orphan the app still shows                                                 |
| A12 | Recipe box round trip                                 | Save, edit, unsave a recipe and a collection in a brand-new household; records appear in and leave the space                                         |

## Track B: an old household converts

| #   | Case                          | Must hold                                                                                                                         |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Before converting             | An old household still works: box readable, recipes shown as drafts, settings offers "convert to group" to an owner only          |
| B2  | Convert, one owner, empty box | Group, handle, space made; settings switches to the group view; the action is gone                                                |
| B3  | Convert with a full box       | Every saved recipe and collection lands in the space once; private and public recipes keep their state; counts match the database |
| B4  | Members who are signed in     | Joined to the group at once                                                                                                       |
| B5  | Members who are not           | Shown as "not in the group yet"; joined the next time they open Buttery; nothing they could see before is lost in between         |
| B6  | Handle step                   | Preview, rules, taken and reserved behave as in Track A                                                                           |
| B7  | Who may convert               | A plain member cannot, by screen or by direct call                                                                                |
| B8  | Interrupted                   | Double click, reload mid-way, or a second owner converting at the same moment: one group, a complete box, no error left on screen |
| B9  | Failure and retry             | A refused or failed convert leaves the household old and usable, and a retry succeeds                                             |
| B10 | Script and screen agree       | A household converted by `migrate-households` and one converted from settings end in the same shape                               |
| B11 | After converting              | New saves, edits, collections, invites and joins all work as for a new household                                                  |
| B12 | No data rewritten             | Rows that existed before are still there, unchanged apart from the new group fields                                               |

## Track C: accessibility

Screens: sign-in (with suggestions open), onboarding, households list, create
household, household settings (group view and old view), the convert dialog,
invite and join pages, the recipe box, a recipe page, collections.

| #   | Check                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------- |
| C1  | axe: no critical or serious findings on each screen, light and dark                                                        |
| C2  | Keyboard only: every flow in A and B can be finished with no mouse; focus is always visible and in a sensible order        |
| C3  | Dialogs: focus moves in, is held, Escape closes, focus returns to the opener                                               |
| C4  | Forms: every field has a name; errors are tied to their field and announced; the handle check result is announced politely |
| C5  | Status: pending, saved, failed and "waiting to join" states are announced, and never by colour alone                       |
| C6  | Phone width (375px) and 320px reflow: nothing cut off, no sideways scroll, targets at least 44px                           |
| C7  | Reduced motion is honoured                                                                                                 |
| C8  | Icons: the Atmosphere mark and badges are hidden when decorative and named when they carry meaning                         |

## Rules for testers

- Fix what you find, add a check that fails without the fix, and report it.
- Never: a feature flag, an edit to an applied migration, a `railway` command, a
  write to any real network, or a change to meal plans or the grocery list.
- Leave commits to the lead. Do not run `pnpm typecheck` or `pnpm test:db` while
  others are testing (the first restarts the dev server's generated files; the
  second shares the database). Use `./node_modules/.bin/tsc --noEmit` in
  `services/web` and single-file `vitest` runs.

## Done when

All three scripts pass, the five older browser suites still pass, and
`pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm --filter @buttery/web test:db`
pass on a quiet stack.
