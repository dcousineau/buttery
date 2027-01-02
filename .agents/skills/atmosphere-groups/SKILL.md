---
name: atmosphere-groups
description: Atmosphere Groups (org.atgrp.*) and the Bluesky group host Buttery runs. Use when touching households-as-groups, household spaces, group handles, roles/membership/invites, signing in as a group, the group-host service (docker-compose, .railway/railway.ts, docs/GROUP_HOST_DEPLOY.md), or org.atgrp lexicons. Vendored spec + group-host docs pinned to the image tag.
---

# Atmosphere Groups

Buttery household = Atmosphere Group. Each household's recipe box and
collections live in a household space on a group host Buttery runs
(`ghcr.io/bluesky-social/group-host`). Members keep own PDS; host is the
group's PDS, space authority and OAuth server.

Answer from the vendored docs below, not memory — spec is beta and moves.
`references/SOURCE` says which host tag + spec day they came from. Host
image tag bump (docker-compose.yml + `.railway/railway.ts`) → re-sync same
commit:

```sh
bash .agents/skills/atmosphere-groups/sync-docs.sh v0.16.0   # new tag here
```

Never hand-edit `references/` — sync overwrites it.

## Where to look

| Question | Read |
| --- | --- |
| What groups, roles, spaces ARE (protocol, app-facing contract) | `references/spec/spec.md` (sections: Group hosts, Roles & Access, Writing as the Group Account, Creating a group, Invites, Migration, at-a-glance table) |
| What host does beyond spec (`org.atgrp.internal.*`) | `references/design/README.md` |
| Group account, DID, handle, repo | `references/design/groups.md` |
| Space reads/writes, credentials, index | `references/design/spaces.md` |
| Join, roles, leave, remove | `references/design/membership.md` |
| App signing in as the group (OAuth, scopes) | `references/design/signing-in.md`, `references/guides/signing-in-as-a-group.md` |
| Rate/size limits | `references/design/limits.md` |
| Moderation, takedowns, labels | `references/design/moderation.md` |
| Moving a group between hosts | `references/design/moving.md` |
| Recovery keys, lost-key cases | `references/design/recovery.md` |
| Exact XRPC/HTTP endpoints + errors | `references/reference/api.md` |
| Env vars (`INVITE_REQUIRED`, `FOUNDER_ISSUERS`, …) | `references/reference/config.md` |
| `atgrp` CLI | `references/reference/cli.md` |
| Host MCP server (`<PUBLIC_URL>/mcp`, one tool per `atgrp` command) | `references/reference/mcp.md`, `references/design/mcp.md` |
| Running/deploying host, volume, secrets | `references/deploying.md`, then Buttery's `docs/GROUP_HOST_DEPLOY.md` |
| Console flows step by step | `references/guides/*.md` (`shots/*.txt` = screen transcripts) |

Grep `references/` before reading whole files.

## Buttery side

- Lexicons: `packages/lexicons/lexicons/org/atgrp/` (read `lexicons/PATCHES.md` rule in AGENTS.md before touch).
- Host client: `services/web/src/lib/atproto/group-host*.ts`.
- Household lifecycle, join, roles, convert: `services/web/src/server/household/**`.
- Space writes: `box-sync.ts` (outbox — row `stale` → write as group → `synced`).
- Design + decisions: `docs/plans/2026-12-12-spaces-and-drafts.md`, its results doc, `docs/GROUP_HOST_DEPLOY.md`.

## Related skills

`lex-client`, `lex-schema`, `lex-data` (vendored from bluesky-social/atproto) —
calling XRPC, validating, and representing data with `@atproto/lex`.
`atproto-skills:atproto-oauth` for OAuth scopes.
