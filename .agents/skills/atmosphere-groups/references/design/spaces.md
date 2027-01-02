# Spaces

A group's private records don't live in one place. Each member writes
them on their own PDS, wherever that is. Yet someone has to decide who
reads and writes, give readers credentials, and know what was written
so a page can show it.

atproto's answer is a space, a non-public store of records whose
authority DID decides who reads and writes. Each writer keeps their own
repo in it on their own PDS ([spaces](https://atproto.com/guides/spaces)),
and a space is named `at:space/<authority>/<type>/<skey>`
([space data](https://atproto.com/guides/spaces-data)). A space's type
is any NSID, but a member's PDS grants an app a type only once it can
read that type's published schema. The host is the
authority of each group's spaces. It also keeps the group's own repo in
each space the group writes in, as any PDS does.

## A group's spaces

Creating a group makes two spaces that come and go with it. Meta
(`at:space/<group>/org.atgrp.meta/self`) holds `org.atgrp.about` and
`org.atgrp.config`. Members (`.../org.atgrp.members/self`) holds roles,
memberships, the labeler and rules. A token writes only those
collections there, plus labels, which are records in the space they
label ([moderating](https://atproto.com/guides/moderating-spaces)).

Apps find a group's other spaces in members, where each one not
`unlisted` has an `org.atgrp.space` record in the group's repo. The
host keeps that list. Nobody writes it, a `com.atproto.space.policy` or
a `com.atproto.memberspace.member` as a record, so each changes only
through the space methods. While meta
is `publicRead`, the group's public repo holds an empty
`org.atgrp.declaration`.

## Deciding who reads and writes

Members come and go, so a space's policy (`org.atgrp.policy`) speaks of
roles, and a new member needs no policy change. It has `publicRead`,
`unlisted` and one grant per role. A grant's `read` lets the role's
holders read. Its `write` lets them write in their own repo and name,
which makes them one of the space's writers. Its `permissions` are
space scopes they hold acting as the group, in that space only. Someone
reads if the space is `publicRead` or a role of theirs has `read`. The
group itself may always read and write its own spaces. The host
publishes each policy in its space as the group's
`com.atproto.space.policy` record, so every reader sees the rules.

Meta is read by `member` and `admin`, and by anyone unless the creator
sets `metaPublicRead: false`. Admins write there as the group, and
nobody in their own name. The members space is read and written by
`member`, which every member holds, so each member's confirmation
syncs. That's fixed, with `publicRead` off, since nobody but members
reads the roster.
A new group's `admin` holds every space permission
([membership](membership.md#roles-and-what-they-grant)). A space moved
here keeps its per-account grants
([moving](moving.md#what-moves-and-what-stays)).
While a group is switched off, the host lets no one in, the group
included.

## atproto's own policies

A group also keeps spaces as any account on a PDS does, under the
space alpha's three policies, so an app built for those works with a
group too:

| Policy                             | Who reads                                            | Whose writes it tracks                                            |
| ---------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------- |
| `com.atproto.personalspace.policy` | the group alone                                      | the group alone                                                   |
| `com.atproto.memberspace.policy`   | its members with `read`, or anyone with `publicRead` | its members with `write`, or anyone not listed with `publicWrite` |
| `com.atproto.managedspace.policy`  | as its managing app answers                          | as its managing app answers                                       |

The host keeps such a policy as given, with its defaults filled in and
any field its lexicon lacks dropped. A memberspace's members are its
list, changed with `putMembers` and `removeMembers` as the group, under
the same scope and roles as `updateSpace`. Taking a member's `write`
away, or taking them off the list, takes them out of the writer set.
Switching a space to another type of policy drops the list for good.
A memberspace with `allowedApps` gives credentials only to a reader
whose `clientAttestation` proves it's one of those apps, the group's
own app included.

A managedspace's app, `<did>#<service>`, is asked with
`com.atproto.managedspace.checkAccess` at each credential and each
write, by service auth from the group, at the origin of the endpoint
its document names. An app that doesn't answer `read` and `write` as
JSON, said so by its `Content-Type`, fails the request
`UpstreamFailure`.

These policies say nothing of roles. In such a space, each role holds,
acting as the group, what its group-wide space permissions reach, so an
admin writes and manages there and a plain member doesn't. The host
publishes the policy only with `publishPolicy`, and each member only
with `publishMembers`, and keeps such spaces out of the group's index.
Each `updateSpace`, and each `putMembers` naming anyone, publishes what
it sets again as one commit, even unchanged.
Only the group's own meta and members spaces must stay under
`org.atgrp.policy`.

## Making, changing and ending a space

The group calls atproto's `createSpace`, `updateSpace`, `deleteSpace`,
`getSpace` and `listSpaces`, through an app signed in as the group
([signing in](signing-in.md)) or a token from `getGroupAuth`.
The session's scope and the member's current role grants must cover
the space's type, authority and key for the requested `manage=` operation.
A role grant can authorize creation, updating or deletion. A space's
policy can grant updating or deletion of that space. `getSpace` and
`listSpaces` show a space to a session whose scope reads it, for a member
who reads it or may change it.
Another account's space is never the group's to change or read this
way: once the scope reaches it, it's refused `NotAuthorized`, before
the space is looked for. The API reference lists the methods.

Making a space is all or nothing, so if its policy can't be published,
the host ends it again. `updateSpace` replaces the policy whole, then
removes writers who may no longer write and stops apps whose member no
longer reads. A caller can't grant more than they hold. They change
grants only of roles they can assign and add only permissions they hold.
They give `read`, `write` or `publicRead` only if they have it there.
At creation, the caller can only give permissions for acting as the
group that they already hold. The roles receiving them must be roles
the caller can assign.
You can submit a policy permission that names both management and record
collections. The host checks both parts separately and saves them as two
permissions. Policy grants apply to resources in their own space.
Publishing to the public repo and uploading blobs use the member's
role records in the members space.

`removeWriter`, under the same check as `updateSpace`, takes one DID out
of a space's writer set until its next allowed write. `clearRecords`
deletes the group's own records in a space as one commit of deletes,
each checked as any delete is, and keeps the published policy and the
index; the repo's log of changes starts over from it. It refuses the meta and members spaces, which hold the group
itself.

A space also goes out and comes back as atproto carries one between
hosts: `exportSpaceMeta` answers its state as an archive (its policy,
members and writer set), `importSpaceMeta` brings such an archive in
in place of what was kept, each writer at the revision the archive
gives it, and `importRepo` brings the group's repo in a space back,
its own or another account's, as a new commit from which its log of
changes starts over. In one of the group's own spaces, the space must
be here first, and its policy is published again with it.
Bringing either in takes `group.configure`, as moving the group does
([moving](moving.md)).

## Giving out credentials

A reader asks the authority with `authorizeSpaceSync` for a short-lived
credential bound to its key, and shows it to each writer's PDS
([space sync](https://atproto.com/guides/space-sync)). Here it's a JWT
the group signs for one space, lasting ten minutes. A person proves who
they are with a delegation token their own key signs. The host spends it
the moment it verifies, before it asks whether the space exists or lets
them in, so one token buys at most one credential, and a token tried for
the wrong space buys none after. It reads no `iat` and takes an `exp` up
to an hour ahead, so it keeps what it spent an hour at most. Without a
token, the host serves only spaces anyone reads. A space the caller
can't read answers `SpaceNotFound`, like a missing one, so its
existence doesn't leak. A `clientAttestation`
names the app reading: a `private_key_jwt` assertion of its own,
`atproto-client-attestation+jwt`, for `<group>#atproto_pds`, lasting
at most an hour, signed by a key its client metadata lists, and taken
once (`InvalidClientAttestation` otherwise). Only a memberspace's
`allowedApps` and a managing app use it.

The host records each credential it gives a person. Removing a member
revokes every unexpired one they hold to the group's spaces, at once
for repos here and by `notifyCredentialsRevoked` to other writers'
PDSes, best effort. Each renewal is checked against the policy again,
so a role or policy change that takes away `read` holds once the
reader's current credential runs out, within ten minutes.

## Hearing of writes

The host keeps each space's writer set, each writer's latest revision
and digest. A writer's PDS reports a write with `notifyRepoUpdate`, by
service auth from the writer's account. The host takes it only for a
repo the space lets write, and each change gets a new space revision.
A writer who loses `write` is removed at once, and being put out
removes them from every space of the group.

A sync service reads a space for an app. It registers to hear of
changes by passing `notify` to `authorizeSpaceSync`, and a new endpoint
must echo a challenge through `confirmRegistration` first, as JSON. The
host calls an endpoint at its origin, whatever path it names. A space
takes 64 registrations that haven't lapsed, so no one can make the host
call endpoints without end on each change. Each authorization renews
the registration. Each change goes to every live registration as
`notifySpaceUpdate`, once, best effort, with the space's revision
before it, and a syncer that sees a gap reads on with `listWriters`. A
lapsed registration is told so at the next change, retried for three
days. A retry's wait is cut by up to half at random, so the notices a
failure left don't all come due at once.

The group is a writer too, in its own spaces and in others, such as
an invite in the invitee's inbox space
([membership](membership.md#invites)). Its repo there has records and a
revision but no signed tree, and a set hash over the records names its
state. For its own spaces the host records each write at once,
internally. An authority elsewhere hears of it by `notifyRepoUpdate`,
retried for a day.

## Reading a space through the host

A page wants a space's records in one request, not one per member's
PDS, so the host keeps an index of each group space. When the writer
set's digest moves, the index re-reads each changed writer, and it
checks every space each minute. It reads a remote writer with a
credential the group gives itself. It reads on from the last revision
with `listRepoOps`, or reads the whole repo with `getRepo` if that
fails, and each record must match its CID.

`listSpaceRecords` brings the index up to date (waiting at most 5
seconds), then answers newest first. `getSpaceBlob` fetches a file only
from a writer that may still write, so no caller can aim the host at a
server of their choosing. The index never decides who reads. Both
methods check the policy on every call.

An app signed in as the group gets a delegation token from
`getDelegationToken`, then calls `authorizeSpaceSync`. Its scope must
hold `read` on the space, and its member must read it at that moment.
The credential is the group's, so it reads everything there, but only
while the app's grant lasts and its member reads. When either ends, the
host revokes its credentials and withdraws its registrations.

`getRecord`, `getRepo`, `getLatestCommit` and `listRepoOps` on the
group's own repo sign their answer with a secret agreed against the
group's `#atproto_kem` key, which proves to that reader alone that this
host answered.

## Reaching other servers

A member's DID document ([DIDs](https://atproto.com/specs/did)) or a
syncer can name any server. So the host reaches them all through a
guard that allows only public addresses over https and follows no
redirects, and no one can aim it at its own network. When `PUBLIC_URL`
is http, for local work, the guard allows any address.

The host keeps a member's DID document 5 minutes, and fetches it again
when a kept key rejects a signature. It reads a document up to 256 KiB
and refuses a `did:web` with a path.

## Ending a space or a group

`deleteSpace` unlists a space and ends it. The host forgets its index,
writers, registrations, grants, credentials and the group's own repo
there. It remembers only that the space was deleted, so
`authorizeSpaceSync` answers `SpaceDeleted` until the address is made
again, and deleting it again does nothing. Every registration is told
`spaceDeleted`, retried for three days. Members' repos in the space
stay on their PDSes, since they're
theirs. Deleting a group tells each registration once, best effort,
and a syncer that misses it learns at its next authorization.
