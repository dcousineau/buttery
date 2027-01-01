# Preview and PR environments

Railway can create a temporary environment for every pull request and delete it when the PR closes or merges. Each one is a copy of a **base environment**. Buttery's base is `preview`, a Railway environment that exists only to be copied. It is never production: copying production would copy production's secrets, analytics and autoscaler token into every PR.

## What a PR environment gets

- Its own Postgres, Redis and services, configured like `preview`. The database starts empty; the web service's pre-deploy step runs the migrations.
- A Railway-provided `*.up.railway.app` domain. Railway gives a PR service a domain only when the matching `preview` service has a Railway-provided one.
- Its own origin without a row in `ENVIRONMENTS`. In `preview`, `BETTER_AUTH_URL` and `VITE_APP_URL` are `https://${{RAILWAY_PUBLIC_DOMAIN}}`. Railway copies that reference as written, and it resolves to each PR's own domain. Production keeps a literal `https://buttery.recipes`.
- atproto sign-in against its own OAuth client, `https://<pr-domain>/oauth-client-metadata.json`. It works because the domain is public HTTPS.
- No PostHog, no LLM calls, no autoscaler and no sync schedule. `preview` has none of those secrets or settings, so there is nothing to copy.

Never run `railway config plan|apply` against a PR environment. `.railway/railway.ts` throws on its name, on purpose: PR environments are configured by copying `preview`, not from the file.

## Setting up `preview`

Follow the bootstrap in [STAGING.md](STAGING.md#bootstrapping-a-new-environment) with these differences:

- The `ENVIRONMENTS` row already exists (`host: null`).
- Step 4 creates a Railway-provided domain instead of a custom one, and needs no DNS:

  ```sh
  railway domain --service buttery --environment preview
  ```

  `preview`'s domain is `buttery-preview.up.railway.app`.

- The bootstrap apply deploys the web service before it has a domain, so `${{RAILWAY_PUBLIC_DOMAIN}}` resolves empty. The origin becomes `https://`, and every request fails with `TypeError: Invalid URL` from `oauth-node`. After you create the domain, redeploy the web service from the latest commit. A restart is not enough, because Vite inlines `VITE_APP_URL` at build time.

Then, in the Railway dashboard, open **Project Settings → Environments**:

1. Enable **PR Environments** with `preview` as the base environment.
2. Enable **Focused PR Environments**, so a PR deploys only the services its changed files affect.
3. Leave **Bot PR Environments** off.

`preview`'s own services may stay stopped (`railway down`) once set up. PR environments copy its configuration, not its running deployments.

## Unverified

Check these on the first PR:

- **The uploads bucket.** It is not known yet whether a PR environment gets its own bucket or references `preview`'s. `preview`'s CORS rule allows any origin (`*`), so uploads work either way. Railway compares bucket origins exactly, with no wildcard subdomains, and each PR has a different domain.
- **The domain at first deploy.** This failed on `preview` itself (see above). If a PR's domain is not assigned before its first build, the PR gets the same `https://` origin and returns HTTP 500. Redeploy that PR's web service to fix it.
