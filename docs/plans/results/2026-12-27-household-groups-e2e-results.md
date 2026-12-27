# Household groups: end-to-end test results

Plan: `docs/plans/2026-12-27-household-groups-e2e-test-plan.md`. Run on 2026-12-27,
local stack, Chromium, real group host in Docker.

## Final run (all suites together, combined tree)

| Suite                             | Accounts        | Checks   |
| --------------------------------- | --------------- | -------- |
| `e2e-new-household.mjs` (Track A) | chef, sous      | 165 pass |
| `e2e-convert-deep.mjs` (Track B)  | baker, grill    | 343 pass |
| `e2e-a11y.mjs` (Track C)          | pastry, saucier | 376 pass |
| `e2e-households.mjs`              | chef, sous      | 49 pass  |
| `e2e-recipe-box.mjs`              | chef, sous      | 40 pass  |
| `e2e-collections.mjs`             | chef, sous      | 53 pass  |
| `e2e-convert-household.mjs`       | baker, grill    | 14 pass  |
| `e2e-migrate-households.mjs`      | baker, grill    | 26 pass  |

Also: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` pass; `pnpm test` passes
(web 1,257); `pnpm --filter @buttery/web test:db` passes (461).

## Bugs found and fixed

New households:

1. Two onboarding tabs made two households and two groups. A first household is now
   refused for someone already in one, under a lock on their user row; the extra
   group is removed.
2. Escape closed the "Create another household" dialog while the household was
   still being made.

Converting old households:

3. A second convert of the same household (two owners, or a reload mid-way) left a
   stale "try again in a minute" error. It now waits up to 20 s for the first.
4. The operator script could miss a group an owner had just started. It re-reads
   once it holds the lock.
5. Raw database error text reached the screen.
6. An error named a person by raw account ID.
7. "Someone else just took that handle" stayed after a free one was picked.
8. Names over the host's 640-byte limit (long emoji) could not convert. The group's
   name is shortened; the household keeps its own.

Accessibility:

9. Pressing a submit button dropped keyboard focus to the top of the page and said
   nothing. The shared `Button` has a `pending` state that keeps focus and is announced.
10. Moving to a new page was silent and could leave focus nowhere.
11. "Copied", "invite link ready", "revoked", "removed" were silent.
12. Focus was lost after rename, revoke and remove member.
13. Errors were not tied to their fields; required fields were not marked.
14. Unnamed fields (invite link, several recipe form fields).
15. The account menu's accessible name did not match its visible text.
16. No visible focus on recipe search, recipe form sections, the "Converted" message.
17. Sideways scroll on phones with sign-in suggestions open; a button cut off at 320px.
18. Small touch targets in several places.
19. Repeated "Enter", "Remove", "Revoke" buttons with nothing to tell them apart.
20. Every recipe page had the same title; missing headings; sidebar not a landmark.

Tests:

21. `migrate.db.test.ts` "does not run beside another run" raced. It now holds the
    lock itself.
22. `recordsIn` in the e2e helper read only the first 50 records.

Also fixed in passing: sign-in showed the OAuth library's own text for a handle
that does not exist.

## Not covered

- Reserved handles in the app: the local host has no reserved list. A throwaway host
  with one refused them the same way as a taken handle.
- The group host being down, in the browser. Covered by database tests with a fake host.
- Real screen readers, real phones, Safari, Firefox.

## Open questions for the owner

1. Pasting the handle as the preview shows it (`@name.household.test`) is refused.
   Strip the app's own domain?
2. "Need a new one? Get started" on the household switcher never works (older than
   this branch). Where should it go?
3. A deleted household's handle stays taken and its group stays on the host.
4. "Not in the group yet" shows only to the converter, until reload. The waiting
   person is never told to sign in again.
5. If the owner who started a half-finished convert has left, nobody else can finish it.
6. Names with no Latin letters all get `household`, `household-2`, …
7. Pinch zoom is turned off in `__root.tsx` (fails WCAG 1.4.4 where honoured).
8. Three brand colour pairs are under 4.5:1: `#e2231a` on `#fff6e3` (4.35),
   `#c21807` on `#f6d4c8` (4.42), `#ff6242` on `#642f1b` (3.6).
9. `/design-sync` is owed for the new button state.
