/// <reference types="node" />
import { bucket, defineRailway, github, image, postgres, preserve, project, redis, ref, service, type VariableValue, volume } from "railway/iac";

// One file, every environment. `railway config plan|apply --environment <name>`
// evaluates it once per environment, and everything that differs between them
// is a lookup in this table or a branch on `production` below — there is no
// second file and no override layer.
//
// Adding an environment: `railway environment new <name>` (EMPTY, never
// `--duplicate` — a duplicate copies production's variables and stages its
// services, which this file then has to fight), add a row here, plan, apply.
// Each environment gets its own Postgres, Redis, bucket and generated secrets;
// nothing is shared but the code. See docs/STAGING.md.
//
// `host: null` means "no custom domain": the environment's origin is whatever
// Railway-provided domain its web service has, read through the
// `${{RAILWAY_PUBLIC_DOMAIN}}` reference at deploy time rather than written
// here. That is what lets PR environments work — Railway copies `preview`'s
// variables into each one verbatim, the reference re-resolves to that PR's own
// `*.up.railway.app` domain, and no PR ever needs a row in this table.
//
// `groupsDomain` is where the environment's group host lives and the suffix of
// its households' handles (`groups.<groupsDomain>`, `@name.<groupsDomain>`). It
// must be a real domain under our DNS, so `preview` has one even though its web
// service does not: PR environments share preview's group host (see below).
const ENVIRONMENTS = {
  production: { host: "buttery.recipes", groupsDomain: "buttery.recipes", branch: "main", enabled: true },
  // The base Railway copies for every PR environment. Non-production by
  // construction (no PostHog, no secrets, no schedule), Railway-provided
  // domain only — PR environments get a domain ONLY when their base service
  // has a Railway-provided one. Its own services can sit stopped
  // (`railway down`); PR environments are copies of its config, not of its
  // running deployments. See docs/PREVIEW.md.
  preview: { host: null, groupsDomain: "preview.buttery.recipes", branch: "main", enabled: true },
  // Staging is switched OFF: the Railway environment is deleted, and plan/apply
  // against it throws below. To bring it back, flip `enabled`, point `branch`
  // at what you want to stage (push it first), and run the bootstrap in
  // docs/STAGING.md from the top — a deleted environment is a new one.
  staging: { host: "staging.buttery.recipes", groupsDomain: "staging.buttery.recipes", branch: "main", enabled: false },
} as const;

export default defineRailway((ctx) => {
  // An environment with no row has no origin, and an origin is not something to
  // guess: it is the OAuth client_id, the CORS rule and every canonical URL.
  const environmentName = ctx.environment ?? "";
  if (!Object.hasOwn(ENVIRONMENTS, environmentName)) {
    throw new Error(`.railway/railway.ts has no entry for environment "${environmentName}". Add it to ENVIRONMENTS, or pass --environment.`);
  }
  const environment = ENVIRONMENTS[environmentName as keyof typeof ENVIRONMENTS];
  if (!environment.enabled) {
    throw new Error(`Environment "${environmentName}" is disabled in .railway/railway.ts. Set enabled: true and follow the bootstrap in docs/STAGING.md.`);
  }

  // The one switch for "this is the real site". Everything keyed on it is an
  // allowlist: a new environment is non-production until this line says so, and
  // so gets no analytics, no public datastore proxies and no shared secrets.
  const production = environmentName === "production";

  // Set ONLY for the first apply into a brand-new environment. Three things
  // cannot be created in the same apply as the resource they hang off — the web
  // service's custom domain, the edge cache in front of it, and the uploads
  // bucket's CORS rule — so the first apply leaves them out and the second
  // adds them:
  //
  //   BUTTERY_IAC_BOOTSTRAP=1 railway config apply --environment <name>
  //   railway domain <host> --service buttery --environment <name>
  //   railway config apply --environment <name>
  //
  // Never set it against an environment that already serves traffic — the plan
  // it produces removes the domain, switches the cache off and leaves the
  // bucket's CORS rule unmanaged.
  const bootstrap = process.env.BUTTERY_IAC_BOOTSTRAP === "1";

  const source = github("dcousineau/buttery", { branch: environment.branch });

  const db = postgres("postgres");

  // Redis — backs the scrape rate limiter (SET NX PX per-account key) and a
  // general-purpose cache. Railway exposes REDIS_URL (private-network host);
  // the web service consumes it as REDIS_URL (see services/web/src/lib/redis.ts).
  const cache = redis("redis");

  // @todo REMOVE BOTH OF THESE once `railway dev` no longer needs them.
  //
  // Public TCP proxies put Postgres and Redis on the open internet, behind
  // nothing but a password. We do not want that — production datastores should
  // be reachable over private networking only, never publicly. They are here
  // solely because `railway dev` cannot work without them.
  //
  // The dependency is structural, not a bug we can wait out quietly: the CLI
  // derives a service's local port mapping from its *public* networking config
  // and nothing else. From the original `railway dev` PR
  // (railwayapp/cli#710, and unchanged since):
  //
  //     pub fn get_ports(&self) -> Vec<i64> {
  //         // networking.service_domains[*].port + networking.tcp_proxies.keys()
  //     }
  //
  // No domain and no TCP proxy → no ports → the generated docker-compose.yml
  // gets no `ports:` key for that service at all, silently, while `railway run`
  // still hands the app a `…@localhost:<port>` URL. The app then spins on
  // ECONNREFUSED with nothing explaining why. `scripts/dev/railway-containers.mjs`
  // fails its readiness probe on exactly that and says so in the log pane.
  //
  // Not a regression — that is how the feature shipped (2025-12-12), and no
  // issue tracks it. `railway dev` is still marked experimental. Watch for a
  // release that decouples local port publishing from public networking; when
  // one lands, delete these two lines and the proxies with them.
  //
  // Worth knowing meanwhile: dev traffic does NOT flow through the public
  // endpoints. `railway dev` allocates its own host port per container and
  // rewrites the service's RAILWAY_TCP_PROXY_DOMAIN/PORT to
  // `localhost:<that port>`, which is what `railway run` injects — so the app
  // always talks to the local container, never to production. Verify with:
  //   railway run --service buttery -- printenv DATABASE_URL REDIS_URL
  //
  // Keyed by application port. Railway assigns the public port itself, and it
  // is unrelated to the local one; never hardcode either.
  //
  // `railway config plan` reports "Update postgres/redis networking" on every
  // run, including immediately after a successful apply — the current-state
  // snapshot reads networking back as null, so it can never see that the
  // proxies already exist. The apply is idempotent (verified: postgres kept its
  // existing proxy id and port), so treat that pair of lines as noise.
  //
  // Production only. Every other environment keeps its datastores on private
  // networking, which is where production's belong too.
  if (production) {
    db.networking = { tcpProxies: { "5432": {} } };
    cache.networking = { tcpProxies: { "6379": {} } };
  }

  // S3-compatible object storage for Buttery-owned uploads (pre-publish recipe
  // images). Buckets are per-environment with isolated credentials. Railway
  // provides BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY/REGION/ENDPOINT as
  // referenceable outputs; the web service consumes them as BLOB_S3_* (see
  // services/web/src/lib/blob-storage.ts). Bytes live here until publish, when
  // they're read back and uploaded to the user's PDS as an atproto blob.
  //
  // This is not an optional feature of the image path — it IS the image path.
  // Every recipe that comes through Buttery has its photo here, and the original
  // URL is never stored. Local dev used to point at this same bucket and now
  // runs its own RustFS container; that is the only difference between the
  // two.
  //
  // The web service never relays the bytes. It signs a URL and the BROWSER talks
  // to this bucket directly — a presigned-form POST to upload, a GET to render.
  // Two consequences that are not visible from the variables below:
  //
  //   * **CORS has to allow the app's origin**, for `POST` and `GET`, or every
  //     upload fails in the browser (`net::ERR_FAILED`, no response headers) with
  //     no server-side trace. `corsRules` below declares it, keyed on this
  //     environment's `publicOrigin`, so a new environment's bucket gets its
  //     rule from the same apply that creates it and a changed origin shows up
  //     in the plan. The list is the bucket's WHOLE rule set — a rule added by
  //     hand is drift and the next apply removes it. It mirrors the rule local
  //     dev applies in services/web/scripts/create-bucket.mjs; change both.
  //     `PUT`/`DELETE` are absent on purpose: the browser only ever POSTs a
  //     presigned form and GETs a presigned URL. Verify with an OPTIONS request
  //     carrying `Origin` + `Access-Control-Request-Method: POST` and look for
  //     `access-control-allow-origin`.
  //   * **One prefix, `uploads/<hashed did>/<ulid>`.** The object never moves:
  //     the browser writes it, the recipe row points at it, publish reads it
  //     back for the PDS blob and deletes it. An upload whose save never arrived
  //     is garbage; ULIDs sort by time, so an expiry lifecycle rule on the prefix
  //     is the cleanup, not a sweeper. `expiryRules` can declare that; none
  //     is set yet.

  // Public origin for this environment. Single source of truth: feeds
  // better-auth (`BETTER_AUTH_URL`), the client bundle (`VITE_APP_URL`, which
  // Vite inlines at build time for og:image / og:url / canonical — see
  // services/web/src/lib/seo.ts), the web service's custom domain and the
  // bucket's CORS rule.
  //
  // Production keeps a literal on purpose. `${{RAILWAY_PUBLIC_DOMAIN}}` also
  // resolves to `buttery.recipes` there today, but only because the custom
  // domain is the service's sole domain; add a Railway-provided one and the
  // reference could flip to it, moving the OAuth client_id and every canonical
  // URL with no diff in this file.
  const publicOrigin = environment.host === null ? "https://${{RAILWAY_PUBLIC_DOMAIN}}" : `https://${environment.host}`;

  // Bucket CORS is bucket config, not a variable, so it cannot use the
  // reference above, and Railway compares origins exactly — no
  // `https://*.up.railway.app`, the apply rejects it. PR domains are not known
  // in advance, so without a fixed host the rule is "*". That is the preview
  // bucket (and PR copies) only, never production's: throwaway data, and every
  // write still needs a presigned form the server signed.
  const corsOrigin = environment.host === null ? "*" : publicOrigin;

  const uploads = bucket("buttery-uploads", {
    region: "iad",
    // Not on an environment's first apply: a bucket that is not deployed there
    // yet has no rules to change, and the apply fails. See `bootstrap`.
    ...(bootstrap
      ? {}
      : {
          corsRules: [
            {
              origins: [corsOrigin],
              methods: ["GET" as const, "POST" as const],
              allowedHeaders: ["*"],
              exposedHeaders: ["ETag"],
              maxAgeSeconds: 3000,
            },
          ],
        }),
  });

  // Where the group host answers (service `group-host` below): its own PUBLIC_URL
  // and the web service's GROUP_HOST_URL. The host's DID is made from this name
  // (`did:web:groups.buttery.recipes`), and every household's DID document in the
  // public PLC directory points at it. Changing it after the first household
  // exists is a migration (`group-host move-host`), not an edit.
  //
  // Per environment, from `groupsDomain`: production answers at
  // `groups.buttery.recipes` and gives out `@name.buttery.recipes`; preview answers
  // at `groups.preview.buttery.recipes` and gives out `@name.preview.buttery.recipes`.
  // Each environment has its own volume, so its own keys and its own households.
  //
  // PR environments have no group host of their own. Railway copies preview's
  // web variables verbatim, so GROUP_HOST_URL (a literal, not a reference) points
  // every PR at preview's host. That is deliberate: every household's DID lives
  // in the public PLC directory for good, and a per-PR host would leave those
  // pointing at an address that dies with the PR. Railway also copies the
  // group-host service itself into each PR, but without the custom domains
  // (Railway never copies those), so the copy answers nobody.
  const groupHostDomain = `groups.${environment.groupsDomain}`;
  const householdWildcard = `*.${environment.groupsDomain}`;
  const groupHostOrigin = `https://${groupHostDomain}`;
  // The web app's origin as seen from the group host. `publicOrigin`'s bare
  // `${{RAILWAY_PUBLIC_DOMAIN}}` would resolve to the group host's OWN domain
  // there, so a host-less environment names the web service explicitly.
  const webOriginForGroupHost = environment.host === null ? "https://${{buttery.RAILWAY_PUBLIC_DOMAIN}}" : publicOrigin;

  // The SDK types `ctx.shared` with an `any` index signature (it can't know a
  // project's shared variables), so pin the type once here rather than letting
  // `any` spread through the env maps below.
  const posthogProjectToken = ctx.shared.POSTHOG_PROJECT_TOKEN as VariableValue;

  // THE analytics gate, for all three services. PostHog is production-only: it
  // captures nothing and writes nothing anywhere else, so dev/test/staging can
  // never dirty the project (services/web/src/lib/analytics.ts,
  // lib/posthog-server.ts, services/pipeline/src/plugins/posthog.ts). Every
  // reader is a strict allowlist on the string "true".
  //
  // Do NOT lift it into a shared variable: shared variables are what
  // `railway run` hands a developer's laptop, which is precisely the leak this
  // closes. It belongs to the deployed service and nothing else.
  //
  // The project token rides with it. Shared variables are per-environment and a
  // new environment has none, so a non-production service must not reference
  // one — and with the gate off nothing would read the token anyway.
  const posthogEnabled = production ? "true" : "false";
  const posthogServerEnv = {
    POSTHOG_ENABLED: posthogEnabled,
    POSTHOG_HOST: "https://us.i.posthog.com",
    ...(production ? { POSTHOG_PROJECT_TOKEN: posthogProjectToken } : {}),
  };

  // GitHub-triggered deploys: pushes to the repo build & deploy automatically.
  //
  // Monorepo (pnpm workspace): Railway builds from the repo root — no
  // rootDirectory — so the whole workspace + lockfile are present. The build
  // filters to the web service and its deps (`@buttery/web...`, trailing `...`
  // pulls in @buttery/lexicons and builds it first). watchPatterns keep pushes
  // that only touch other future services from rebuilding web.
  const web = service("buttery", {
    source,
    // The custom domain and the edge cache in front of it. Neither can be part
    // of an environment's FIRST apply: Railway registers a custom domain only
    // through `railway domain` (an apply that names an unregistered one is
    // rejected), `railway domain` needs the service to exist, and the cache
    // refuses to switch on for a service with no public domain. `bootstrap`
    // at the top of this file breaks the cycle.
    //
    // The cdn values are the platform defaults written out, because an
    // undeclared `cdn` block is one `railway config apply` switches off.
    // `railway cdn status --service buttery` reads the live settings back.
    ...(bootstrap
      ? {}
      : {
          // No custom domain without a host. The Railway-provided domain is
          // created once by `railway domain --service buttery` and is not
          // something this file declares (pull omits them, apply leaves them).
          ...(environment.host === null ? {} : { domains: [environment.host] }),
          cdn: {
            enabled: true,
            htmlCaching: "auto" as const,
            defaultTtlSeconds: 7200,
            staleWhileRevalidate: true,
            purgeOnDeploy: "html" as const,
          },
        }),
    build: {
      buildCommand: "pnpm install --frozen-lockfile && pnpm --filter @buttery/web... build",
      watchPatterns: ["services/web/**", "packages/food/**", "packages/lexicons/**", "packages/pipeline-contract/**", "pnpm-lock.yaml"],
    },
    // Runs after build, before the new container serves traffic, inside the
    // built app image with DATABASE_URL injected. Migrations must succeed
    // (exit 0) or the deploy is aborted and the old container keeps serving.
    // `migrate latest` is idempotent, so a no-op deploy re-runs it harmlessly.
    // Requires kysely-ctl in the web package `dependencies` (Railpack prunes
    // devDeps from the runtime image). The web service owns the db shape for
    // now; when db is extracted to @buttery/db this filter moves with it.
    preDeploy: "pnpm --filter @buttery/web db:migrate:up",
    start: "pnpm --filter @buttery/web start",
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // Redis — scrape rate limiter + general cache (private networking).
      REDIS_URL: cache.env.REDIS_URL,
      // Public origin — used as better-auth baseURL and to derive the atproto
      // OAuth client_id / redirect URI.
      BETTER_AUTH_URL: publicOrigin,
      // Same origin, exposed to the Vite build so it's inlined into the client
      // bundle for SEO/OG absolute URLs (must be present at BUILD time).
      VITE_APP_URL: publicOrigin,
      // Generated by Railway on first apply in each environment (better-auth
      // wants 32+ chars); preserveExisting keeps the current value thereafter.
      BETTER_AUTH_SECRET: { generator: "secret(44)", preserveExisting: true },
      // Analytics gate (see `posthogEnabled` above). The VITE_ half is inlined
      // into the client bundle at BUILD time, the bare half is read at RUNTIME
      // by posthog-node (services/web/src/lib/posthog-server.ts), which talks
      // to PostHog's ingestion host directly rather than the client
      // reverse-proxy. The token is a public `phc_` client key, kept out of
      // this open-source repo in a Railway shared variable; Railway injects the
      // resolved reference into both the build and runtime environments.
      VITE_PUBLIC_POSTHOG_ENABLED: posthogEnabled,
      VITE_PUBLIC_POSTHOG_HOST: "https://event.buttery.recipes",
      ...(production ? { VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: posthogProjectToken } : {}),
      ...posthogServerEnv,
      // The atproto publish gate's override (lib/posthog-server.ts). Production
      // leaves it unset and asks the PostHog flag. Anywhere else there is no
      // PostHog, so the gate FAILS CLOSED and nothing reaches a PDS until an
      // operator sets this to "true" in the dashboard — a deliberate act,
      // because a record published from staging is a real record on the real
      // network that production's sweep will index. preserve() keeps that
      // hand-set value (or its absence) across applies.
      ATPROTO_PUBLISH_ENABLED: preserve(),
      // Object storage (buttery-uploads bucket) — S3-compatible, virtual-hosted.
      BLOB_S3_ENDPOINT: ref(uploads, "ENDPOINT"),
      BLOB_S3_REGION: ref(uploads, "REGION"),
      BLOB_S3_BUCKET: ref(uploads, "BUCKET"),
      BLOB_S3_ACCESS_KEY_ID: ref(uploads, "ACCESS_KEY_ID"),
      BLOB_S3_SECRET_ACCESS_KEY: ref(uploads, "SECRET_ACCESS_KEY"),
      // The Atmosphere Groups host every household lives on. Required: a deployed
      // app with this unset refuses to start a household rather than guess
      // (services/web/src/lib/atproto/group-host-url.ts). The public origin, not
      // the private one: it is stored on each household's row as its host.
      GROUP_HOST_URL: groupHostOrigin,
    },
  });
  // Future services live in this same monorepo and are added as sibling
  // service() entries, each with its own narrow watchPatterns so they build
  // independently of web:
  //   - a dedicated api service → filter @buttery/api..., watch services/api/** + shared packages
  // Shared code they consume (lexicons today; db later) goes under packages/.

  // --- Data pipelines (BullMQ) ---------------------------------------------
  //
  // One package (@buttery/pipeline), deployed as two services because the two
  // halves scale for different reasons: exactly one dashboard is enough and it
  // has to stay up, while the worker fleet grows with the backlog and shrinks
  // when it drains. See services/pipeline/README.md.
  //
  // Both install the whole workspace and run the package's start script, with no
  // build step (Node 26 runs the TypeScript directly), and share one
  // watchPatterns set, so a change to the package redeploys the pair together
  // and they never run different code. Three workspace packages are in the set
  // because the workflows read them, and a change to one that did not redeploy
  // the pair would leave the fleet running by yesterday's rules:
  // `packages/recipe-schemas/**` (atproto-sync renders records through it),
  // `packages/food/**` (recipe-enrichment matches ingredient lines through its
  // lexicon and classifies from its traits), and `packages/pipeline-contract/**`
  // (the queue and step names the web app enqueues against — a rename there that
  // reached only one side is the exact failure that package exists to prevent).
  const pipelineBuild = {
    buildCommand: "pnpm install --frozen-lockfile",
    watchPatterns: ["services/pipeline/**", "packages/food/**", "packages/pipeline-contract/**", "packages/recipe-schemas/**", "pnpm-lock.yaml"],
  };

  // The producer + Bull Board UI. Holds no queue state of its own — everything
  // it shows lives in Redis — so it is a plain stateless HTTP service.
  //
  // It has NO generated domain in this file: Railway domains are created by the
  // platform and `railway config pull` deliberately omits them. Give it one with
  //   railway domain --service pipeline
  // (or add a custom subdomain to `domains:` here once its DNS exists). The board
  // is behind basic auth either way — see PIPELINE_AUTH_PASSWORD below.
  const pipeline = service("pipeline", {
    source,
    build: pipelineBuild,
    start: "pnpm --filter @buttery/pipeline start",
    // Gates zero-downtime deploys, and matters more here than usual: the
    // autoscaler lives in this service, so a container that is up but not
    // serving is also a fleet that has stopped being resized.
    healthcheck: "/health",
    env: {
      REDIS_URL: cache.env.REDIS_URL,
      // Every role autoloads `plugins/db.ts`, and `plugins/env.ts` requires
      // DATABASE_URL to be present for all of them — so the server needs it to
      // boot even though it runs no jobs. Omitting it here (on the theory that
      // only the fleet touches the recipe index) crashed `pipeline` at env
      // parse. The pool itself is lazy: `new Pool()` opens no socket until
      // something queries, so an idle server costs postgres nothing.
      DATABASE_URL: db.env.DATABASE_URL,
      // Read by the service to require a board password and to bind 0.0.0.0.
      NODE_ENV: "production",
      PIPELINE_AUTH_USER: "buttery",
      // The board shows every job payload and can retry, promote and delete
      // jobs, so it is never public. Railway generates this on first apply and
      // preserveExisting keeps it thereafter; read the value out of the service's
      // variables in the dashboard to log in.
      PIPELINE_AUTH_PASSWORD: { generator: "secret(44)", preserveExisting: true },

      // --- schedules ---------------------------------------------------------
      // Hourly (UTC), the same cadence the retired cron service ran on. Cost-optimal default; index-on-write covers Buttery's own writes, so
      // this only reconciles cross-app edits. Tighten to */15 only if freshness
      // demands it (measure a real sweep first).
      //
      // Read by the SERVER, not the workers: the server reconciles BullMQ's job
      // schedulers at boot, and it is the one process there is exactly one of.
      // Emptying this variable removes the scheduler rather than orphaning it.
      //
      // Empty in `preview`: every PR environment copies it, and N open PRs each
      // sweeping the live network hourly is N times the relay load for data
      // nobody looks at. Run one by hand there (`sync:trigger`) when a PR needs it.
      ATPROTO_SYNC_SCHEDULE: environmentName === "preview" ? "" : "0 * * * *",

      // How many repos one sweep may sweep at once, across the whole fleet.
      // BullMQ enforces it in Redis rather than per process, which is what makes
      // it survive the autoscaler moving `pipeline-worker`'s replica count
      // around underneath it. Read by the SERVER, which reconciles it onto the
      // queue at boot the same way it does the schedule.
      ATPROTO_SYNC_MAX_IN_FLIGHT: "8",

      // The same limit for the second workflow: how many recipes the fleet may
      // classify at once. It matters more here than it looks, because the
      // producer never throttles — an hourly sweep that advances a few thousand
      // sync rows enqueues a few thousand `enrich` jobs in one pass, and this is
      // the only thing that stops them crowding out everything else on the fleet.
      //
      // Read by the SERVER, like the one above: `reconcile.ts` and `/workflows`
      // are the only readers of a workflow's `globalConcurrency`, so setting it
      // on `pipeline-worker` would be a variable nothing reads. There is no
      // RECIPE_ENRICHMENT_SCHEDULE to go with it: backfill is a deliberate act
      // (plan D15), reached with POST /jobs/recipe-enrichment.
      RECIPE_ENRICHMENT_MAX_IN_FLIGHT: "16",

      // --- queue: recipe-enrichment, LLM second opinion ----------------------
      // The `llm-enrich` job (services/pipeline/src/queues/recipe-enrichment/).
      // Read by the WORKER, which is the only process that ever calls a model —
      // the same set is on `pipeline` so a job triggered from that container
      // behaves identically instead of silently skipping.
      //
      // FAIL-CLOSED. `LLM_ENRICHMENT_ENABLED` is the whole gate, and this file
      // does not own its value: preserve() keeps whatever the operator set in
      // the Railway UI, because an apply overwriting a kill switch is the one
      // thing a kill switch must never suffer — and leaving it undeclared is
      // no better, since an undeclared variable is one apply DELETES. Unset
      // means disabled (`plugins/env.ts` defaults it to "false"), so a new
      // environment spends nothing, and turning the LLM on or off is a
      // dashboard edit plus a restart, not a commit.
      LLM_ENRICHMENT_ENABLED: preserve(),
      LLM_ENRICHMENT_PROVIDER: "openrouter",
      // OpenRouter is a gateway, so switching MODELS is this one line rather
      // than a new registry entry, dependency and secret. No default in code
      // (llm plan §6.1): a missing or wrong id should be a runtime error
      // someone reads at deploy rather than a constant that quietly rots in
      // the source tree. Slugs are at openrouter.ai/models.
      LLM_ENRICHMENT_MODEL: "google/gemini-2.5-flash-lite",
      OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1",

      // PostHog, for the prompt and `$ai_generation` capture. Same project as
      // web's — the gate and the ingestion host are the same variables, read by
      // the pipeline's own posthog-node client (plugins/posthog.ts).
      ...posthogServerEnv,
      // The prompts API is the odd one out: @posthog/ai's `Prompts` client
      // authenticates with a PERSONAL api key against the APP host, and uses
      // the project TOKEN above to select the project — not the project token
      // against the ingestion host (llm plan §5.2).
      //
      // POSTHOG_PROJECT_ID is deliberately NOT set: nothing reads it. The
      // hand-rolled REST fetch it existed for is gone, and the official client
      // identifies the project from POSTHOG_PROJECT_TOKEN. The id (538428, the
      // "Buttery" project) is still what a human needs for the §5 PostHog-side
      // setup — it just is not a variable this service consumes.

      // Secrets IaC cannot mint, set by hand in the dashboard on both pipeline
      // services (the personal key needs exactly the `llm_prompt:read` scope).
      //
      // They are DECLARED here — as preserve() — precisely because this file
      // does not own their values. A variable that exists in Railway but not in
      // the authoring file is drift, and drift is what `railway config apply`
      // deletes; leaving them undeclared put a "- Delete variable" line for
      // each of them in every plan, one apply away from wiping the OpenRouter
      // key and the PostHog personal key out from under a running fleet.
      //
      // preserve() is not the same as declaring an empty string. preserve
      // entries are filtered out of the patch entirely (SDK
      // `variablesToEnvironmentConfig`), so an apply never writes a value — it
      // only stops the delete, and cannot clobber a hand-set or sealed one. In
      // an environment where these were never set there is simply no value and
      // the code fails closed: the provider refuses to build and the step
      // records an error rather than guessing.
      OPENROUTER_API_KEY: preserve(),
      POSTHOG_PERSONAL_API_KEY: preserve(),
      //
      // LLM_INPUT_TOKEN_PRICE_USD / LLM_OUTPUT_TOKEN_PRICE_USD are also unset:
      // they are only needed if PostHog cannot price the model itself
      // (llm plan §5.3) — check the first real generations before setting them.

      // --- autoscaler --------------------------------------------------------
      // The loop is opt-in and OFF until a Railway API token exists.
      //
      // `RAILWAY_API_TOKEN` is preserve()d for the same reason as the two keys
      // above: IaC cannot mint a token, but it will happily delete one it does
      // not know about. Create a *project* token scoped to this environment
      // (project settings → Tokens) and set RAILWAY_API_TOKEN on this service in
      // the dashboard. Until then the fleet simply stays where it is set.
      RAILWAY_API_TOKEN: preserve(),
      AUTOSCALE_TARGET_SERVICE: "pipeline-worker",
      AUTOSCALE_MIN_REPLICAS: "1",
      AUTOSCALE_MAX_REPLICAS: "5",
      AUTOSCALE_BACKLOG_PER_REPLICA: "25",
      AUTOSCALE_INTERVAL_SECONDS: "60",
      AUTOSCALE_SCALE_DOWN_COOLDOWN_SECONDS: "300",
      // Flip to "true" for the first run after setting the token: the loop then
      // logs every decision it would have made without touching the fleet.
      AUTOSCALE_DRY_RUN: "false",
    },
  });

  // The consumer fleet. Stateless by construction — no HTTP, nothing kept
  // between jobs — which is the precondition for Railway adding and removing
  // replicas underneath it. A removed replica is drained rather than killed, and
  // `worker.close()` finishes its in-flight jobs before exiting.
  //
  // NOTE: `replicas` is deliberately absent. The autoscaler owns that number at
  // runtime via serviceInstanceUpdate, and declaring it here would make every
  // `railway config apply` yank the fleet back to a hardcoded count — including
  // in the middle of a backlog. The bounds live in the autoscaler's
  // AUTOSCALE_MIN/MAX_REPLICAS above, which is the only place they belong.
  //
  // No healthcheck either: there is no server to probe. Railway treats a
  // long-running process with no healthcheck path as healthy once it starts.
  const pipelineWorker = service("pipeline-worker", {
    source,
    build: pipelineBuild,
    start: "pnpm --filter @buttery/pipeline start:worker",
    env: {
      REDIS_URL: cache.env.REDIS_URL,
      // Workflows read and write the recipe index. Private networking; web's
      // preDeploy owns the migrations, so this service ships no DDL.
      DATABASE_URL: db.env.DATABASE_URL,
      // Read by the `atproto-sync` workflow, which is the retired cron service's
      // sweep — same code, same variables, now living in @buttery/pipeline.
      // ATPROTO_PLC_URL is deliberately unset: absent, the sweep resolves DIDs
      // through plc.directory, which is what production wants.
      RELAY_URL: "https://relay1.us-east.bsky.network",
      NODE_ENV: "production",

      // --- queue: recipe-enrichment, LLM second opinion ----------------------
      // The `llm-enrich` job (services/pipeline/src/queues/recipe-enrichment/).
      // Read by the WORKER, which is the only process that ever calls a model —
      // the same set is on `pipeline` so a job triggered from that container
      // behaves identically instead of silently skipping.
      //
      // FAIL-CLOSED. `LLM_ENRICHMENT_ENABLED` is the whole gate, and this file
      // does not own its value: preserve() keeps whatever the operator set in
      // the Railway UI, because an apply overwriting a kill switch is the one
      // thing a kill switch must never suffer — and leaving it undeclared is
      // no better, since an undeclared variable is one apply DELETES. Unset
      // means disabled (`plugins/env.ts` defaults it to "false"), so a new
      // environment spends nothing, and turning the LLM on or off is a
      // dashboard edit plus a restart, not a commit.
      LLM_ENRICHMENT_ENABLED: preserve(),
      LLM_ENRICHMENT_PROVIDER: "openrouter",
      // OpenRouter is a gateway, so switching MODELS is this one line rather
      // than a new registry entry, dependency and secret. No default in code
      // (llm plan §6.1): a missing or wrong id should be a runtime error
      // someone reads at deploy rather than a constant that quietly rots in
      // the source tree. Slugs are at openrouter.ai/models.
      LLM_ENRICHMENT_MODEL: "google/gemini-2.5-flash-lite",
      OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1",

      // PostHog, for the prompt and `$ai_generation` capture. Same project as
      // web's — the gate and the ingestion host are the same variables, read by
      // the pipeline's own posthog-node client (plugins/posthog.ts).
      ...posthogServerEnv,
      // The prompts API is the odd one out: @posthog/ai's `Prompts` client
      // authenticates with a PERSONAL api key against the APP host, and uses
      // the project TOKEN above to select the project — not the project token
      // against the ingestion host (llm plan §5.2).
      //
      // POSTHOG_PROJECT_ID is deliberately NOT set: nothing reads it. The
      // hand-rolled REST fetch it existed for is gone, and the official client
      // identifies the project from POSTHOG_PROJECT_TOKEN. The id (538428, the
      // "Buttery" project) is still what a human needs for the §5 PostHog-side
      // setup — it just is not a variable this service consumes.

      // Secrets IaC cannot mint, set by hand in the dashboard on both pipeline
      // services (the personal key needs exactly the `llm_prompt:read` scope).
      //
      // They are DECLARED here — as preserve() — precisely because this file
      // does not own their values. A variable that exists in Railway but not in
      // the authoring file is drift, and drift is what `railway config apply`
      // deletes; leaving them undeclared put a "- Delete variable" line for
      // each of them in every plan, one apply away from wiping the OpenRouter
      // key and the PostHog personal key out from under a running fleet.
      //
      // preserve() is not the same as declaring an empty string. preserve
      // entries are filtered out of the patch entirely (SDK
      // `variablesToEnvironmentConfig`), so an apply never writes a value — it
      // only stops the delete, and cannot clobber a hand-set or sealed one. In
      // an environment where these were never set there is simply no value and
      // the code fails closed: the provider refuses to build and the step
      // records an error rather than guessing.
      OPENROUTER_API_KEY: preserve(),
      POSTHOG_PERSONAL_API_KEY: preserve(),
      //
      // LLM_INPUT_TOKEN_PRICE_USD / LLM_OUTPUT_TOKEN_PRICE_USD are also unset:
      // they are only needed if PostHog cannot price the model itself
      // (llm plan §5.3) — check the first real generations before setting them.

      // This service runs no autoscaler and reads no Railway API — the token is
      // preserve()d only because one is already set here, and an undeclared
      // variable is a variable `railway config apply` deletes. If you decide the
      // fleet should not hold an API token at all, remove it in the dashboard
      // first and drop this line after; do not let the plan do it for you.
      RAILWAY_API_TOKEN: preserve(),
    },
  });

  // There is no `atproto-cron-sync` service any more. The sweep it ran hourly is
  // now the `atproto-sync` workflow, scheduled by BullMQ and drained by
  // `pipeline-worker` above — see services/pipeline/src/workflows/atproto-sync/.
  //
  // Deleting it is a DESTRUCTIVE plan item, so the apply that lands this change
  // needs `railway config apply --confirm-destructive`. Nothing is lost with it:
  // the service held no volume and no state, and its DATABASE_URL and RELAY_URL
  // moved to `pipeline-worker`. The sweep is still runnable by hand, now as
  // `pnpm --filter @buttery/pipeline sync:trigger`.

  // --- Atmosphere Groups host ----------------------------------------------
  //
  // Every household is an Atmosphere Group: an atproto account of its own, whose
  // PDS, space host and OAuth server is this one service (Rust over SQLite,
  // upstream image, nothing built here). Local twin: `group-host` in
  // docker-compose.yml. First deploy, checks and backups:
  // docs/GROUP_HOST_DEPLOY.md.
  //
  // LOSING THIS VOLUME LOSES EVERY HOUSEHOLD'S ACCOUNT, for good. It holds the
  // recipes and memberships (`host.sqlite`), the photos, and `host-secrets.json`:
  // the rotation key that signs every group's identity. The host mints that file
  // on its first start and takes no key from the environment, so there is no
  // secret to declare here and no way to set the same key again. A new, empty
  // volume boots cleanly with NEW keys and controls none of the old groups. Never
  // approve a plan that deletes, detaches, shrinks or moves it.
  //
  // Backups are Railway volume snapshots: same project and environment only, and
  // wiping the volume deletes them too. They are not the off-site copy; the
  // runbook has that. IaC can add a schedule here but cannot remove one.
  const groupHostData = volume("group-host-data", { region: "us-east4-eqdc4a", sizeMB: 1024 });

  const groupHost = service("group-host", {
    // Pinned on purpose, and the same version docker-compose.yml runs: spec and
    // server are both beta, and Buttery calls `org.atgrp.internal.*` methods that
    // may change between releases. Bump both together, with a backup first.
    source: image("ghcr.io/bluesky-social/group-host:0.16.0", { autoUpdates: { type: "disabled" } }),
    // No `start`: it would replace the image's entrypoint (tini), which is what
    // hands SIGTERM to the host.
    healthcheck: "/xrpc/_health",
    healthcheckTimeout: 60,
    // Exactly one, forever. Two hosts over one SQLite directory interleave commits
    // to the same repos. Railway refuses replicas on a service with a volume and
    // stops the old deployment before the new one mounts it, so each deploy is a
    // short outage by design. No autoscaler may ever target this service.
    replicas: 1,
    deploy: {
      // Railway's default grace is 0s, SIGKILL at once. The host finishes requests
      // under way within 30.
      drainingSeconds: 30,
      restartPolicyType: "ALWAYS",
      // The ceilings the host's own compose file sets.
      limitOverride: { containers: { cpu: 2, memoryBytes: 2 * 1024 ** 3 } },
    },
    volumeMounts: { "/data": { ...groupHostData, backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] } },
    // Two custom domains, one port. The first is the host itself. The wildcard is
    // every household's handle: anyone resolving `@name.buttery.recipes` asks
    // `https://name.buttery.recipes/.well-known/atproto-did`, and the host answers
    // by the Host header. Railway issues one wildcard certificate for all of them,
    // so a new household needs no new DNS record and no new certificate, and the
    // host's on-demand route (`/tls/ask`) goes unused.
    //
    // THIS FILE CANNOT CREATE THE DNS RECORDS. Each domain needs a routing CNAME
    // and an ownership TXT, and the wildcard an `_acme-challenge` CNAME as well;
    // Railway shows the values once the domains exist.
    //
    // The wildcard is only the names nobody else claimed. `docs` (GitHub Pages) and
    // `event` (PostHog) keep working because an exact DNS record beats it. A new
    // subdomain needs its own record AND its label in RESERVED_ADDRESSES below.
    //
    // GAP: a household cannot be SERVED at a domain of its own (`riders.org`). Each
    // would need adding here by hand. Using such a domain as a handle still works;
    // the family proves it on their own DNS.
    //
    // Like the web service's domain, these cannot be part of an environment's
    // FIRST apply: register each with `railway domain <host> --service group-host
    // --environment <name>` after the bootstrap apply, then apply again.
    ...(bootstrap
      ? {}
      : {
          domains: [
            { domain: groupHostDomain, port: 2600 },
            { domain: householdWildcard, port: 2600 },
          ],
        }),
    env: {
      PORT: "2600",
      // Railway mounts volumes as root and the image runs as uid 1000, which could
      // not write there. This is Railway's documented remedy.
      RAILWAY_RUN_UID: "0",
      DATA_DIR: "/data",
      // https is also what puts the host in real-network mode: it then asks other
      // people's servers over https at public addresses only.
      PUBLIC_URL: groupHostOrigin,
      HANDLE_DOMAIN: `.${environment.groupsDomain}`,
      PLC_URL: "https://plc.directory",
      HANDLE_RESOLVERS: "well-known,https://public.api.bsky.app",
      // Labels no household may take: real subdomains, likely ones, and names that
      // would read as Buttery itself. Checked only when a group is made. A group
      // that already has a label keeps it, so add a name BEFORE it is needed.
      RESERVED_ADDRESSES: [
        // in use
        "docs,event,groups,lexicon",
        // web and infrastructure
        "www,web,app,api,auth,oauth,login,account,accounts,admin,dashboard,status,cdn,assets,static,img,images,media,files,uploads,blog,m,mobile",
        "group,household,households,invite,pds,plc,relay,pipeline,worker,dev,test,staging,preview,beta,demo",
        // mail and DNS
        "mail,email,smtp,imap,pop,mx,webmail,autodiscover,autoconfig,ftp,ns1,ns2,localhost",
        // names that would pass for Buttery
        "buttery,official,team,staff,help,support,contact,security,abuse,postmaster,hostmaster,webmaster,noreply,legal,privacy,terms,billing,about",
      ].join(","),

      // GAP: with "false", ANYONE with an atproto account can start a group here,
      // not only Buttery, and so hold any unreserved `@name.buttery.recipes`.
      // Buttery starts a group as the person founding the household, so "true"
      // refuses every new household until that person is a founder.
      // PROVISIONING_CLIENTS does not help: it says which app may ask, and the
      // founder check still runs on the person.
      //
      // The host's own way to close it is FOUNDER_ISSUERS: Buttery signs a
      // ten-minute admission for the person and redeems it before `createGroup`.
      // That needs app code that does not exist yet (a `did:web:buttery.recipes`
      // document, its signing key, and the `redeemAdmission` call and scope). When
      // it does, set FOUNDER_ISSUERS: "did:web:buttery.recipes" and flip this.
      INVITE_REQUIRED: "false",
      // Buttery's production client id, exactly as oauth-node.ts builds it; never
      // `*` out here. Buttery calls `createGroup`, not `provisionGroup`, and signing
      // in as a group needs no allowlist, so nothing depends on this today.
      PROVISIONING_CLIENTS: `${webOriginForGroupHost}/oauth-client-metadata.json`,
      // GAP: on, but coarser than the host intends. It believes `X-Forwarded-For`
      // only from loopback and RFC 1918/ULA peers, and Railway's edge has been seen
      // connecting from 100.64.0.0/10, which is neither. Strangers behind one edge
      // node then share one allowance (3000 requests per 5 minutes) with each other
      // and with Buttery. If households start seeing 429s this is why. The fix is a
      // small proxy in front on the private network, not "off".
      RATE_LIMITS: "on",

      // Who may read the host's logs and take a group down: comma-separated DIDs,
      // set by hand in the dashboard. Not secret, but whose account it is does not
      // belong in an open-source repo. preserve() so an apply never deletes it.
      HOST_ADMINS: preserve(),

      // Deliberately unset: PDS_CRAWLERS. It asks relays to read this host, and
      // households are private; handles and DIDs resolve without it.

      SERVICE_NAME: production ? "Buttery households" : `Buttery households (${environmentName})`,
      HOME_URL: webOriginForGroupHost,
      PRIVACY_POLICY_URL: `${webOriginForGroupHost}/privacy`,
      TERMS_OF_SERVICE_URL: `${webOriginForGroupHost}/terms`,
    },
  });
  // The image also carries the host's console, a second web app, and it is NOT
  // deployed: Buttery approves its own sign-in as a group. So a person who opens a
  // household's handle in a browser is redirected to a console page that 404s, and
  // no OTHER app can sign in as a household until the console runs.

  return project("buttery", {
    resources: [db, cache, uploads, web, pipeline, pipelineWorker, groupHostData, groupHost],
  });
});
