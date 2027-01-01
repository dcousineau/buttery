# Deploying the host

A group host is a server that other servers on the network must reach. Members' PDSes, relays and apps fetch from it at its own domain, and at every group's handle, over https. It holds the keys that sign each group's identity, and those keys can't be replaced once they're lost. So running it takes more than starting a container. You need a domain and a wildcard name, a proxy that routes by path, an upgrade that never runs two hosts at once, and backups that keep the keys safe.

The steps below set each of these up on one machine with Docker and a reverse proxy. Every variable named here is described in [the configuration reference](reference/config.md). What the host is, and what's still to come, is in [the design overview](design/README.md).

## What runs

A group is an atproto account of its own, with no one person behind it. The host is a PDS whose accounts are all groups. On top of what a PDS does, it decides who reads and writes each group's spaces, and it's where apps sign in as a group. Members keep their own accounts on their own PDSes.

One image, `group-host:current`, carries three programs. The host, `group-host`, is a Rust server over SQLite. The console is a SvelteKit app where people start and run groups, built into `/app/build`. The command is `atgrp`. The host and the console run as two containers from that image, behind one domain.

## Pulling the image

Each released version is published as an image, tagged with its version, at `ghcr.io/bluesky-social/group-host`. Pull one and name it as the steps below do:

```sh
docker pull ghcr.io/bluesky-social/group-host:<version>
docker tag ghcr.io/bluesky-social/group-host:<version> group-host:current
```

For example, to run 0.3.0:

```sh
docker pull ghcr.io/bluesky-social/group-host:0.3.0
docker tag ghcr.io/bluesky-social/group-host:0.3.0 group-host:current
```

The versions, and what changed in each, are in `CHANGELOG.md`. Pin the one you run, and move to a newer one on purpose, since the host holds keys that can't be replaced. `latest` names the newest version, if you'd rather take each as it comes.

## Building the image

Or build it yourself from the repository root, and name the commit you're building:

```sh
docker build --build-arg GROUP_HOST_COMMIT=$(git rev-parse HEAD) -t group-host:current .
```

The commit is compiled into the host, so a running host can tell you which build it is. Without the argument, the host reports its commit as `null`. The console is built from `web/` with `lexicons/` beside it, since its types are made from the lexicons.

Details:

- The Rust stage uses `rust:1.100-bookworm`, the toolchain CI tests with, and builds with `--locked` in the `deploy` profile. That's `release` without LTO and with 16 codegen units, so a rebuild is quick and uses every core. The cargo registry and `target/` are cache mounts, so a second build on the same machine rebuilds only the crates that changed.
- The console stage and the final image use `node:24.22.1-bookworm-slim`, the version `.node-version` names. The console stage runs `npm ci` and `npm run build`. adapter-node bundles the console's dependencies, so no `node_modules` is copied.
- The final image adds `ca-certificates` and `tini`, which runs as PID 1. It runs as uid 1000, with `DATA_DIR=/data`, `PORT=2600`, and `group-host` as its default command.

## Running it with compose

`deploy/docker-compose.yml` runs the host and the console. Copy it onto the machine, and put a `.env` beside it. The compose project is named `group-host`.

The two services are `host`, running `group-host` on port 2600, and `console`, running `node /app/build` on port 2601. Neither publishes a port. A reverse proxy in front terminates TLS and reaches them over a docker network they share. That network is external to the compose file, so create it first and attach the proxy to it:

```sh
docker network create group-host
```

On that network the host answers as `group-host` and the console as `group-host-console`. The console reaches the host at `http://host:2600`, over the project's own network.

A `.env` for a host at `group.example.com`, whose groups take handles under `groups.example.com`:

```sh
GROUP_HOST_DOMAIN=group.example.com
GROUP_HOST_HANDLE_DOMAIN=.groups.example.com
GROUP_HOST_CRAWLERS=https://bsky.network
GROUP_HOST_DATA=/var/lib/group-host
```

Compose reads these and passes each to the host under the name the host knows:

| `.env` | Sets | Unset |
| --- | --- | --- |
| `GROUP_HOST_DOMAIN` | host `PUBLIC_URL` as `https://<domain>`, console `ORIGIN` the same | required |
| `GROUP_HOST_HANDLE_DOMAIN` | `HANDLE_DOMAIN`, with its leading dot | required |
| `GROUP_HOST_PLC_URL` | `PLC_URL` | `https://plc.directory` |
| `GROUP_HOST_INVITE_REQUIRED` | `INVITE_REQUIRED`, `false` to let anyone start a group ([letting people start groups](#letting-people-start-groups)) | `true` |
| `GROUP_HOST_FOUNDER_ISSUERS` | `FOUNDER_ISSUERS`, the apps whose word makes someone a founder ([letting people start groups](#letting-people-start-groups)) | none |
| `GROUP_HOST_PROVISIONING_CLIENTS` | `PROVISIONING_CLIENTS` | none |
| `GROUP_HOST_CRAWLERS` | `PDS_CRAWLERS` | none |
| `GROUP_HOST_SIGNUP_PDS` | `SIGNUP_PDS` | `https://bsky.social` |
| `GROUP_HOST_BLOB_UPLOAD_LIMIT` | host `BLOB_UPLOAD_LIMIT` and console `BODY_SIZE_LIMIT` | `52428800` |
| `GROUP_HOST_LOG` | `RUST_LOG` | `info` |
| `GROUP_HOST_ADMINS` | `HOST_ADMINS`, the operators who read its logs and stats and may always start groups | none |
| `GROUP_HOST_RESERVED_ADDRESSES` | `RESERVED_ADDRESSES`, the labels under the handle domain your deployment uses for something else, which no new group may take | none |
| `GROUP_HOST_LOGS_KEEP` | `LOGS_KEEP` | `500000` |
| `GROUP_HOST_RATE_LIMITS` | `RATE_LIMITS`, `on` or `off` ([limits](design/limits.md)) | `on` |
| `GROUP_HOST_SERVICE_NAME`, `GROUP_HOST_LOGO_URL`, `GROUP_HOST_HOME_URL`, `GROUP_HOST_PRIVACY_POLICY_URL`, `GROUP_HOST_TERMS_OF_SERVICE_URL`, `GROUP_HOST_SUPPORT_URL`, `GROUP_HOST_CONTACT_EMAIL`, `GROUP_HOST_BACKGROUND_LIGHT_URL`, `GROUP_HOST_BACKGROUND_DARK_URL`, `GROUP_HOST_PRIMARY_COLOR`, `GROUP_HOST_PRIMARY_COLOR_DARK`, `GROUP_HOST_PALETTE` | the same without `GROUP_HOST_`, how the host shows itself ([config](reference/config.md#how-it-shows-itself)) | the console's own name and colours, no logo, links or backgrounds |
| `GROUP_HOST_DATA` | the directory mounted at `/data` | `/var/lib/group-host` |
| `GROUP_HOST_PROXY_NETWORK` | the proxy's docker network | `group-host` |

The host's own default handle domain, `.test`, isn't for a deployed host, so compose refuses to start without `GROUP_HOST_HANDLE_DOMAIN`. One variable sets both upload limits, so the console never refuses an upload the host would take. An empty list is the same as an unset one.

The data directory must exist and be owned by uid 1000 before the first start. Then:

```sh
sudo install -d -o 1000 -g 1000 /var/lib/group-host
docker compose up -d
```

### A proxy on the machine

If your proxy runs on the machine itself rather than in docker, publish the two ports on the loopback address only. Put a `docker-compose.override.yml` beside the compose file, which compose reads with it:

```yaml
services:
  host:
    ports:
      - "127.0.0.1:2600:2600"
  console:
    ports:
      - "127.0.0.1:2601:2601"
```

Then the proxy reaches the host at `127.0.0.1:2600` and the console at `127.0.0.1:2601`, wherever the examples below say `group-host:2600` and `group-host-console:2601`. The compose file still names the external network, so create it as above even though the proxy doesn't join it.

## Routing through the proxy

The console passes the host's paths on to it: `/console/`, `/oauth-client-metadata.json`, `/xrpc/`, `/oauth/`, `/.well-known/` and `/img/`. It uses `fetch`, which can't carry a websocket. Relays read a PDS's repos through `com.atproto.sync.subscribeRepos`, which is a websocket, so it must reach the host directly. So the proxy splits by path. It sends `/xrpc/*`, `/oauth/*`, `/.well-known/*` and `/img/*` to `group-host:2600`, and everything else to `group-host-console:2601`. The console's pages, `/console/*` and `/oauth-client-metadata.json` work through the console.

Both containers sit behind the one domain. The host takes the console's address to be its own (`CONSOLE_URL` defaults to `PUBLIC_URL`), and this layout makes that true. PDSes and relays fetch the host's DID document at `/.well-known/did.json` and its OAuth metadata from that origin. The host's own DID is `did:web:<domain>` unless `SERVICE_DID` says otherwise.

The host's [limits](design/limits.md) count each person by the address in `X-Forwarded-For`, which it reads only from a proxy on the machine or the private network, as the console and Caddy are here. Caddy sets it to the address it saw, and the console passes it on. If a CDN sits in front of Caddy, list the CDN's ranges in Caddy's `trusted_proxies`. Otherwise everyone it carries counts as one of its addresses.

## Giving groups their handles

A group's handle is its name followed by the handle domain, such as `hikers.groups.example.com`. Anyone resolving the handle asks `https://hikers.groups.example.com/.well-known/atproto-did`. The host answers with the DID of the group that the request's `Host` header names. So every handle must reach the host over https, including those of groups made after the host was set up.

You need a wildcard DNS record for the handle domain, a certificate for each handle, and a proxy rule sending those names to the host. A Caddyfile for both domains, with a wildcard certificate (which needs a DNS challenge):

```
group.example.com {
	@notfirehose not path /xrpc/com.atproto.sync.subscribeRepos*
	request_body @notfirehose {
		max_size 60MB
	}
	@host path /xrpc/* /oauth/* /.well-known/* /img/*
	reverse_proxy @host group-host:2600 {
		lb_try_duration 20s
		lb_try_interval 250ms
	}
	reverse_proxy group-host-console:2601 {
		lb_try_duration 20s
		lb_try_interval 250ms
	}
}

*.groups.example.com {
	tls {
		dns <provider> ...
	}
	reverse_proxy group-host:2600
}
```

`lb_try_duration` holds each request through the second or two the host is down while it restarts. The body limit sits above the upload limit. It skips the firehose, since Caddy can't upgrade a request to a websocket once `request_body` wraps it, and then relays never hear from the host. How groups are named and made is in [Groups](design/groups.md).

If you'd rather not give the proxy DNS credentials, it can get each handle's certificate the first time someone asks for it. Before it does, it asks the host at `/tls/ask?domain=<name>`. The host answers 200 for the address of a group that's on, and 404 for any other name under the handle domain. So nobody can spend the proxy's certificate limits on made-up names. In place of the wildcard block above:

```
{
	on_demand_tls {
		ask http://group-host:2600/tls/ask
	}
}

*.groups.example.com {
	tls {
		on_demand
	}
	reverse_proxy group-host:2600
}
```

## Groups' own domains

A group that takes a handle on a domain of its own, such as `riders.org`, may have the host serve it there from its settings ([its own domain](design/groups.md#its-own-domain)). The group points the domain's A and AAAA records, and `www.` under it, at the host's addresses. The proxy can't know those domains ahead of time, so it gets each one's certificate the first time someone asks for it, asking `/tls/ask` first as above. The host answers 200 for a group's own domain, or `www.` under it, while the group is on. So nobody can point DNS at the host and spend its certificate limits. Every other name goes to the host unchanged, and the host redirects there or answers nothing. One `on_demand_tls` block serves both this and the handles:

```
{
	on_demand_tls {
		ask http://group-host:2600/tls/ask
	}
}

https:// {
	tls {
		on_demand
	}
	reverse_proxy group-host:2600
}
```

Before it serves a group at its domain, the host checks that the domain reaches it by asking `https://<domain>/xrpc/com.atproto.server.describeServer` for its own DID. If your host can't reach its own public addresses from inside, it asks `DOMAIN_CHECK_AT` instead, with the domain as the `Host`.

## A site at a group's address

At a group's address, the host answers its own paths (`/.well-known/` and `/xrpc/`) and sends a visitor at `/` to the group's page in the console. Any other path gets a 404. To show a site of your own there, give the address a block of its own in the Caddyfile. Caddy picks the block that names the address over the wildcard, and gets its certificate as it would for any site it names. So it needs no DNS credentials and doesn't ask `/tls/ask`.

The block keeps sending the host's paths to the host, so the handle still resolves and apps still reach the group. It serves everything else from a directory on the machine:

```
hikers.groups.example.com {
	@host path /.well-known/* /xrpc/*
	handle @host {
		reverse_proxy group-host:2600
	}
	handle {
		root * /srv/sites/hikers
		file_server
	}
}
```

Put the site's `index.html` and the files it loads in `/srv/sites/hikers`. If Caddy runs in docker, mount that directory into its container. To send visitors somewhere else, put `redir https://hikers.example.org{uri}` in the last `handle` in place of `root` and `file_server`. To run an app there, put `reverse_proxy <app>:<port>` there instead.

The same block works for a group's own domain, with the domain (`riders.org`) named in place of the address. The host answers that domain's `/.well-known/atproto-did` whether or not the group is switched on there.

## Letting people start groups

A new host starts groups only for its founders. Its operators (`GROUP_HOST_ADMINS`) are always founders, so you can start one as soon as it's up. Anyone else needs an invite code, or you add them yourself.

To hand out a code that five people may use, run `atgrp` signed in as an operator:

```sh
atgrp admin invite-code create --uses 5
```

It prints the code, like `group-example-com-k3j9x-a8q2m`. Someone redeems it in the console's Start a group or Move pages, or with `--invite-code` on `atgrp group create`, `group move` or `account import`. That makes them a founder for good, so they won't need a code again. `atgrp admin invite-code list` shows each code and who used it.

To make someone a founder without a code:

```sh
atgrp admin founder add alice.example.com
```

You can also let an app you trust decide who starts groups here. Name its DID in `GROUP_HOST_FOUNDER_ISSUERS` (`did:web:grain.social`, say). The app then signs a short-lived admission for a person and sends them to your console's Start a group page with it, and they become a founder. Its DID document has to name the key it signs with ([groups](design/groups.md#an-app-vouching-for-someone)).

For an open host, where anyone signed in may start a group, set `GROUP_HOST_INVITE_REQUIRED=false`. The [command reference](reference/cli.md) has the rest of `atgrp admin`.

## Taking a group down

To stop a group on your host whose own admins won't, run as an operator:

```sh
atgrp admin group takedown riders.groups.example.com
```

Nobody can read it or write as it until you run the same with `--undo`, and nothing it holds is deleted. Its admins can't switch it back on, but they can move it to another host or delete it ([groups](design/groups.md#taken-down-by-the-host)). What its members posted in its spaces is on their own servers.

## Checking it is up

`GET /xrpc/_health` answers with the host's version and the commit it was built from:

```sh
curl https://group.example.com/xrpc/_health
{"version":"0.1.0","commit":"dc64028..."}
```

As it starts, the host logs a `serving` line with its `public_url`, `did`, `version` and `commit`. It also asks each relay in `GROUP_HOST_CRAWLERS` to read its firehose, as it starts and every 20 minutes after, logging `asked the relay to crawl` or `requestCrawl failed` with the relay and why ([how relays hear of a group](design/groups.md#how-relays-hear-of-a-group)). The host's lines are JSON. Both containers log through docker's `journald` driver, so their lines stay in the machine's journal after a container is removed:

```sh
docker compose logs -f host
journalctl CONTAINER_NAME=group-host-host-1 --since today
```

The host also keeps its lines in `logs.sqlite`, in its data directory. It keeps the last 500,000 at info and below (`LOGS_KEEP`), and none longer than 30 days. Beside them, in `stats.sqlite`, it counts its requests by day and route, and the MCP tools called. Name the accounts that run it in `GROUP_HOST_ADMINS`. They can then read both from anywhere with `atgrp admin logs` and `atgrp admin stats`, signed in as themselves. Each answer carries `x-trace-id`, and `admin logs --trace` takes it to show every line of that request:

```sh
atgrp admin logs --level warn
atgrp admin logs --trace 0af7651916cd43dd8448eb211c80319c
atgrp admin stats --days 30
```

Compose checks the host at `/xrpc/_health` and the console at `/_app/version.json`, a file the build writes, which the console answers without the host. Each is checked every second for up to 60 seconds while starting, then every 30 seconds.

## Upgrading

The host's SQLite database holds the groups' repos, spaces and members. The host makes its writes take turns within its own process, so two hosts over one data directory would interleave commits to the same repos. So never run the host twice over one data directory. To upgrade, make the new `group-host:current`, pulled or built as above, then stop the old host and start the new one:

```sh
docker pull ghcr.io/bluesky-social/group-host:<version>
docker tag ghcr.io/bluesky-social/group-host:<version> group-host:current
docker compose stop host
docker compose up -d host
docker compose up -d console
```

On SIGTERM the host answers the requests already under way, within its 30-second grace period, then exits. The proxy holds new requests until the new host answers. Compose replaces the console the same way. It keeps no state, so a rollout could start a new console beside the old one instead. Neither service sets `container_name`, so that stays possible. When it's stopped, the console finishes its requests within a 35-second grace period.

## Backing up

The data directory holds everything the host knows. There's `host.sqlite`, the database of accounts, repos, spaces, members, tokens and the index. There are the blobs, and there's `host-secrets.json`, which holds the host's keys. `logs.sqlite` and `stats.sqlite`, its logs and counts, need no backing up.

The host writes `host-secrets.json` the first time it starts, and it isn't set in config. Among its keys is the rotation key the host signs every group's PLC operations with. If it's lost, a group whose stewards hold no recovery key of their own can never change its identity again. [Recovery](design/recovery.md) explains what stewards can hold.

The database runs in WAL mode, so copying the file while the host runs can give a broken copy. Take a snapshot with SQLite instead:

```sh
sqlite3 /var/lib/group-host/host.sqlite "VACUUM INTO '/backup/host-$(date +%F).sqlite'"
```

Copy the snapshot and the blobs off the machine on a schedule. Keep `host-secrets.json` apart from them, somewhere fewer people and systems can read, since anyone holding it can change every group's identity. Then restore a backup onto a spare machine to know it works. Scheduled backups aren't in the repository yet.

## Running the command

The image carries `atgrp`, so the command runs in the host's container, or in one of its own:

```sh
docker compose exec host atgrp --help
docker run --rm group-host:current atgrp --help
```

When the host's address changes, `group-host move-host` points every group's DID document at the new one. It runs once, over the data directory, with the host stopped and `.env` already naming the new domain. Run it first with `--dry-run` to see what it would change:

```sh
docker compose stop host
docker compose run --rm host group-host move-host --from https://old.example.com --dry-run
docker compose run --rm host group-host move-host --from https://old.example.com
docker compose up -d host
```

[Moving](design/moving.md) explains what a move changes. Every command is listed in [the command reference](reference/cli.md), and every method in [the API reference](reference/api.md). Building and testing the host are in [Development](development.md).
