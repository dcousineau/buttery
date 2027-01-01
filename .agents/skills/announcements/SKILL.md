---
name: announcements
description: Manage Buttery's system announcement banner (the strip across the top of every page) from start to finish, with no PostHog dashboard. Use when asked to announce, post, publish, schedule, edit, retarget, take down or check a banner, notice, outage message, maintenance warning or feature blurb on the live site.
user-invocable: true
---

# System announcements

One banner, one message at a time. Message = JSON in payload of PostHog flag `system-announcement`. Flag condition pick audience. App server read flag each minute, render banner itself.

**Whole interface = `pnpm --filter @buttery/web announcement`.** No dashboard, no hand-made API call. Script validate JSON with same schema app use, so what it accept will render.

| Want | Command (after `pnpm --filter @buttery/web announcement`) |
| --- | --- |
| See what live | `status` |
| Publish, edit, retarget, reschedule | `publish --file <abs path> --audience everyone\|logged-in` |
| Take down | `end` |

`publish` and `end` = dry run. Add `--yes` to do it.

## Flow

1. `status`. Something already live? Publish REPLACE it. Tell user what get replaced.
2. Write JSON to temp file (not in repo). Use absolute path — pnpm run script from `services/web`.
3. Dry run `publish`. Show user the message, audience, times in their timezone.
4. **Get user yes, then `--yes`.** This is production, everybody see it. User already gave exact wording AND audience AND said publish → that is the yes. Same for `end`.
5. Wait ~90s, `status` again. Site line must show new id. Logged-in audience no can check this way — say so, no claim you saw it.

Audience not stated → ask. No guess between everyone and logged-in.

## Message

```json
{
  "id": "maintenance-2027-01-09",
  "tone": "notice",
  "title": "Maintenance Saturday at 9 pm ET",
  "body": "Buttery will be offline for about 20 minutes.",
  "cta": { "label": "Details", "href": "/about" },
  "dismissible": true,
  "startsAt": "2027-01-08T09:00:00-05:00",
  "endsAt": "2027-01-09T21:30:00-05:00"
}
```

- `id` — lowercase slug, 3–64. **Dismissal remembered by id.** New message = new id, always. Same id only for typo fix; people who dismissed it stay dismissed. Important change → new id.
- `tone` — `news` shipped thing (pale butter), `notice` planned work (butter), `outage` broken NOW (red). No outage tone for anything else.
- `title` — required, max 80. Must stand alone.
- `body` — optional, max 400.
- `cta` — optional. Label max 30. `href` = `/path` on site, or `https://`. External open new tab by itself. Check link work first.
- `dismissible` — required. `true` unless people truly need to see it whole time (outage).
- `startsAt` / `endsAt` — optional, ISO 8601 WITH offset. Set `endsAt` whenever end known, so nobody must remember. Unknown → tell user it stay until `end`.

Extra fields rejected. Source of truth: `services/web/src/lib/announcement.ts`.

## Copy

Sentence case, plain words, no emoji, curly quotes (’ “ ”). Say what happen, who hit, when over. Title + body + label ≤ 100 characters → everything visible. Longer → body fold behind “More” (dry run say which). Times need timezone. No promise user did not give you.

## Key

Script read `POSTHOG_PERSONAL_API_KEY` from `services/web/.env`, or `--key-file <path>`. Missing → user make personal API key in PostHog with scopes `feature_flag:read` + `feature_flag:write`, limited to project 538428. Never ask for key in chat, never print it. In Sesh: `request_secret`, pass its file to `--key-file`. Else user put it in `.env` self.

## Preview local

PostHog off outside production, so use override. Uncomment in `services/web/.env`:

```
ANNOUNCEMENT_OVERRIDE='{"id":"local-test","tone":"news","title":"Hello","dismissible":true}'
ANNOUNCEMENT_OVERRIDE_AUDIENCE=logged-in
```

Restart web (`local-dev` skill). Audience line optional, default everyone. Put back comment after. Dismissed it → change id. New tone or layout change need this; ordinary message no need.

## Wrong?

- Flag ON, site show no banner → under 2 minutes old: wait. Scheduled or ended: see `phase`. Audience `logged-in`: signed-out page correct to show none. Else: app version with banner not deployed, or PostHog read fail — web logs, search `[announcement]`.
- `409` → somebody edit flag meanwhile, or PostHog want approval. `status`, look, retry once. No force.
- `CUSTOM` audience → somebody edit condition by hand. Publish overwrite it. Ask user first.
- Site totally down → banner down too. It live in app. Tell user they need other channel.
