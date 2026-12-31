# Deploying the group host

Every household is an Atmosphere Group, and every group lives on the `group-host`
service declared in `.railway/railway.ts`. This is the order to bring it up in
production, and how to keep it. The reasons behind each setting are comments in that
file. The host's own guide is
[`docs/deploying.md`](https://github.com/bluesky-social/group-host/blob/v0.16.0/docs/deploying.md).

Do these steps **before** deploying a web build that creates households.

## Environments

`.railway/railway.ts` serves every environment, and each gets its own group host,
volume, keys and households. The names follow the environment's host:

| Environment | Host answers at                  | Households get                  |
| ----------- | -------------------------------- | ------------------------------- |
| production  | `groups.buttery.recipes`         | `@name.buttery.recipes`         |
| staging     | `groups.staging.buttery.recipes` | `@name.staging.buttery.recipes` |

The steps below are written for production. For another environment, pass
`--environment <name>` to every `railway` command and swap the names. Staging needs
its own DNS records (`groups.staging`, `*.staging`, and their challenge and ownership
records). In a brand-new environment the host's two domains are left out of the
bootstrap apply, like the web service's: after it, register each with
`railway domain <host> --service group-host --environment <name>`, then apply again
(see `docs/STAGING.md`).

## 1. Plan and apply

From the repo root, logged in to Railway (`railway login`) and linked to `buttery` /
`production`:

```sh
railway config plan --environment production
```

Expect these additions and nothing destructive:

- service `group-host` with two custom domains, `groups.buttery.recipes` and `*.buttery.recipes`
- volume `group-host-data`, mounted at `/data`, with daily, weekly and monthly backups
- variable `GROUP_HOST_URL` on `buttery`

`Update postgres/redis networking` appears in every plan and is noise. **Stop if the plan
removes the `buttery.recipes` domain** from `buttery`: it exists in Railway but not in the
file. Then:

```sh
railway config apply --environment production
```

The host starts, and writes its keys, before any DNS exists. That is fine.

## 2. DNS records

DNS for `buttery.recipes` is at Namecheap (`dns1.registrar-servers.com`). Read the exact
names and values from Railway: `group-host` → Settings → Public Networking, or
`railway domain list --service group-host --json`.

| Record                          | Type  | Why                                                  |
| ------------------------------- | ----- | ---------------------------------------------------- |
| `groups`                        | CNAME | Routes the host's own name                           |
| `*`                             | CNAME | Routes every household's handle                      |
| `_acme-challenge`               | CNAME | Lets Railway issue the wildcard certificate          |
| one ownership record per domain | TXT   | Railway answers 404 for a domain until it is present |

- Add the `groups` CNAME even though `*` looks like it covers it. A record underneath
  `groups` (such as its TXT) stops the wildcard from applying to `groups`.
- Leave the existing records alone: the root, `docs` (GitHub Pages), `event` (PostHog) and
  the mail (MX) records. Exact records win over `*`.
- After this, every unused name (`www.buttery.recipes`, typos) reaches the group host
  instead of failing to resolve.

No record is ever added per household. Railway says a certificate normally follows within an
hour, and DNS can take up to 72.

## 3. Operator account

There are **no secrets to set**. The host makes its own keys on its first start.

Set one variable by hand on `group-host` in the dashboard, then redeploy the service:

- `HOST_ADMINS`: the DID of the account that runs the host (comma-separated for several).
  It can read the host's logs and take a group down. Without it, nobody can.

## 4. Check it

```sh
curl https://groups.buttery.recipes/xrpc/_health
curl https://groups.buttery.recipes/xrpc/com.atproto.server.describeServer
curl https://groups.buttery.recipes/.well-known/did.json
```

- `_health` answers `"version":"0.16.0"`.
- `describeServer` answers `"did":"did:web:groups.buttery.recipes"` and
  `"availableUserDomains":[".buttery.recipes"]`.

Check the wildcard with a name nobody has. A `404` **with a valid certificate** is the right
answer; a certificate error means `_acme-challenge` is wrong or still pending.

```sh
curl -i https://no-such-household.buttery.recipes/.well-known/atproto-did
```

Tell the host's 404 from Railway's: the host's carries `access-control-allow-origin: *`.

Check that the neighbours survived: `https://buttery.recipes`, `https://docs.buttery.recipes`,
`https://event.buttery.recipes`.

Once a household exists, its handle must answer with its DID:

```sh
curl https://<name>.buttery.recipes/.well-known/atproto-did
```

## 5. Save the keys

`/data/host-secrets.json` signs every household's identity. If it is lost, those identities
can never be changed or moved again. Anyone who has it can change all of them.

```sh
railway volume files --volume group-host-data download /host-secrets.json ./host-secrets.json
```

Put it in a password manager, apart from the other backups, and delete the local copy. The
file never changes, so once is enough. Never commit it.

## 6. Backups

Railway snapshots the volume daily (kept 6 days), weekly (27) and monthly (89). Snapshots
restore only into this project and environment, and wiping the volume deletes them. So also
take a copy off Railway on a schedule; nothing automates this yet. Do not copy
`host.sqlite` directly while the host runs, because recent writes sit in a separate file.
Make a clean copy first (the image has Node but no `sqlite3`):

```sh
railway ssh --service group-host
# inside the container, all on one line:
node -e 'new (require("node:sqlite").DatabaseSync)("/data/host.sqlite").exec("VACUUM INTO \u0027/data/host-backup.sqlite\u0027")'
exit
```

```sh
railway volume files --volume group-host-data download /host-backup.sqlite ./host-backup.sqlite
railway volume files --volume group-host-data delete /host-backup.sqlite
```

The delete matters: the next `VACUUM INTO` refuses to overwrite a file. Download the blobs
(household photos) from the same volume as well; `railway volume files --volume group-host-data
list /` shows what is there.

Practise a restore once: service → Backups → **Restore into new service**, check it starts,
then delete the copy.

The volume starts at 1 GB. Growing `sizeMB` is live; it can never shrink. Set a usage alert,
because a full volume stops every household from saving.

## 7. Upgrading

1. Read the host's `CHANGELOG.md` for every version in between. Buttery calls
   `org.atgrp.internal.*` methods, which may change.
2. Try it locally: change the tag in `docker-compose.yml`.
3. Take a manual backup in Railway.
4. Change the tag in `.railway/railway.ts` to match, then plan and apply.

Railway stops the old host before starting the new one, so expect a short outage. Never run
two hosts over one volume.

## Before the first production household

A household's identity is written to the public PLC directory for good, so settle these first:

- [ ] Both domains show verified in Railway, and every check in step 4 passes.
- [ ] `groups.buttery.recipes` and `.buttery.recipes` are the final names.
- [ ] `RESERVED_ADDRESSES` lists every subdomain Buttery might want. A group that already has
      a name keeps it.
- [ ] `host-secrets.json` is saved off Railway, and one restore has been tried.
- [ ] `HOST_ADMINS` is set.
- [ ] **Someone has decided about open sign-up.** With `INVITE_REQUIRED` at `"false"`, anyone
      with an atproto account can start a group here and hold an unreserved
      `@name.buttery.recipes`. `"true"` blocks new Buttery households until the app can vouch
      for people (`FOUNDER_ISSUERS`). See the comment in `.railway/railway.ts`.
- [ ] Someone has accepted the rate-limit gap described there, or put a proxy in front.
