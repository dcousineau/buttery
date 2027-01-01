# Staging

> **Staging is currently switched off.** The Railway environment has been deleted, and its row in `ENVIRONMENTS` has `enabled: false`, so `railway config plan|apply --environment staging` throws. The rest of this page describes staging when it is on. To turn it back on, see [Re-enabling staging](#re-enabling-staging).

Staging is a second Railway environment in the `buttery` project, at <https://staging.buttery.recipes>. It runs the same three services (`buttery`, `pipeline`, `pipeline-worker`) as production, built from a branch, so a change can be exercised on real infrastructure before it reaches `main`.

One authoring file, [`.railway/railway.ts`](../.railway/railway.ts), describes every environment. Its `ENVIRONMENTS` table maps an environment name to its host, deploy branch and `enabled` flag; anything else that differs is a branch on the `production` boolean. An environment with no row in the table, or with `enabled: false`, makes the file throw.

## Re-enabling staging

A deleted environment comes back as a new one: empty database, new secrets, a new domain verification token.

1. Set `enabled: true` on the `staging` row, and set `branch` to what you want to stage.
2. Follow [Bootstrapping a new environment](#bootstrapping-a-new-environment) from step 1, skipping step 2 (the row exists).
3. In step 4, the DNS records at Namecheap must match the new values Railway prints. While staging is off, the old `staging` CNAME and `_railway-verify.staging` TXT records should not exist: a CNAME left pointing at a Railway host nobody owns is a subdomain-takeover risk.

## How staging differs from production

|                                          | production                                           | staging                                                                              |
| ---------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| URL                                      | `https://buttery.recipes`                            | `https://staging.buttery.recipes`                                                    |
| Deploy branch                            | `main`                                               | `ENVIRONMENTS.staging.branch` (`main` until something needs holding back)            |
| Postgres, Redis, uploads bucket          | its own                                              | its own; nothing is shared but the code                                              |
| `BETTER_AUTH_SECRET`                     | generated                                            | generated, different                                                                 |
| PostHog                                  | on                                                   | off (`POSTHOG_ENABLED=false`, `VITE_PUBLIC_POSTHOG_ENABLED=false`, no project token) |
| Public TCP proxies on Postgres and Redis | yes                                                  | no (private networking only)                                                         |
| Bucket CORS                              | `corsRules`, origin `https://buttery.recipes`        | `corsRules`, origin `https://staging.buttery.recipes`                                |
| atproto OAuth client                     | `https://buttery.recipes/oauth-client-metadata.json` | `https://staging.buttery.recipes/oauth-client-metadata.json`                         |
| `ATPROTO_SYNC_SCHEDULE`                  | `0 * * * *`                                          | `0 * * * *` (reads the real network into staging's own database)                     |

Staging's Postgres starts empty; the web service's pre-deploy step runs the migrations.

## Deploy flow

Railway's GitHub integration deploys an environment on every push to its branch, subject to each service's `watchPatterns`. There is no promotion step: production deploys from `main`, staging from whatever `ENVIRONMENTS.staging.branch` says.

To stage a feature branch:

1. Push the branch (it must exist on GitHub before Railway can follow it).
2. Set `branch` on the `staging` row of `ENVIRONMENTS`.
3. `railway config plan --environment staging`, then `railway config apply --environment staging`.

To return to normal, set `branch` back to `main` and apply again.

## Applying infrastructure changes

```sh
railway config plan --environment production
railway config plan --environment staging
railway config apply --environment <env>
```

Add `--project buttery` if the checkout is not linked. After editing `railway.ts`, plan both environments, because one file feeds both. A settled environment's plan reads "already up to date".

## Per-environment secrets

Some variables are declared as `preserve()`: `railway config apply` neither sets nor deletes them, so each environment's value is whatever an operator entered in the Railway dashboard. In staging these are unset today, which is fine:

| Variable                   | Service                   | Effect while unset in staging                    |
| -------------------------- | ------------------------- | ------------------------------------------------ |
| `OPENROUTER_API_KEY`       | pipeline, pipeline-worker | no LLM calls                                     |
| `LLM_ENRICHMENT_ENABLED`   | pipeline, pipeline-worker | LLM enrichment off (fail-closed)                 |
| `POSTHOG_PERSONAL_API_KEY` | pipeline, pipeline-worker | no PostHog personal-API access from the pipeline |
| `RAILWAY_API_TOKEN`        | pipeline                  | autoscaler off                                   |
| `ATPROTO_PUBLISH_ENABLED`  | buttery                   | publishing off                                   |

Set one with the dashboard's Variables tab for the staging environment, or `railway variables --set NAME=value --service <service> --environment staging`.

Publishing deserves care. Staging has no PostHog, so the publish gate fails closed. If you set `ATPROTO_PUBLISH_ENABLED=true` in staging, recipes published there are real records on the real atproto network, and production's sweep will index them. Turn it on only deliberately.

## Bootstrapping a new environment

A few resources cannot be created in the same apply as the resource they hang off: the web service's domain, the edge cache (`cdn`) and the bucket's `corsRules`. `BUTTERY_IAC_BOOTSTRAP=1` omits them from the first apply. Never set it against an environment that already serves traffic; its plan removes the domain, turns the cache off and leaves CORS unmanaged.

1. Create the environment **empty**. Never use `--duplicate`: it copies production's variables and stages its services, which `railway.ts` then has to fight.

   ```sh
   railway environment new <name>
   ```

2. Add a row to `ENVIRONMENTS` in `.railway/railway.ts` (`host`, `branch`).
3. First apply, without the domain, cdn and CORS:

   ```sh
   BUTTERY_IAC_BOOTSTRAP=1 railway config apply --environment <name>
   ```

4. Attach the domain, then add the records it prints at your DNS host (a `CNAME` for the host and a `_railway-verify.<subdomain>` `TXT`). The verification token is per domain, so read it from Railway rather than from here:

   ```sh
   railway domain <host> --service buttery --environment <name>
   railway domain status <host> --service buttery --environment <name> --json
   ```

5. Deploy the bucket into the new environment. The bootstrap apply creates the bucket but does not deploy it there, and the next apply then fails on CORS. Get the bucket id from `railway bucket list --json`, then commit an environment patch with the `railway api` mutation `environmentPatchCommit(environmentId, patch, commitMessage)`, using this patch:

   ```json
   { "buckets": { "<bucketId>": { "region": "iad", "isCreated": true } } }
   ```

6. Second apply, now without bootstrap, to add the domain, cdn and CORS:

   ```sh
   railway config apply --environment <name>
   ```

7. `railway config plan --environment <name>` must report "already up to date".

## Gotchas

- **OAuth is a separate client per environment.** Staging's `client_id` is its own metadata URL, so users sign in to staging separately. That URL has to stay publicly reachable (no auth wall, no IP allowlist), or the user's PDS cannot fetch it and sign-in fails.
- **Staging is kept out of search by `robots.txt`**, which is `Disallow: /` everywhere today. If production ever opens up, staging needs its own rule.
- **A hand-added bucket CORS rule is drift.** `corsRules` is the bucket's whole rule set and the next apply removes anything else. Local dev has its own rule in `services/web/scripts/create-bucket.mjs`; keep the two in sync.
- **Skipping bootstrap step 5 breaks the second apply**, because the bucket is not deployed in the new environment yet and its CORS rule cannot be set.
- **A changed `host` is a changed origin.** It moves the OAuth `client_id`, the CORS rule and every canonical URL together, so plan and apply deliberately.
