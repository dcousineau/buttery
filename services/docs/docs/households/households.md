---
ail: 4
title: Households and Groups
sidebar_position: 1
description: What a Buttery household is, who can see what you put in it, how people join and leave, and what draft, household only, and public mean.
---

# Households and Groups

A household is the people you cook with, and the recipe box you share with them.

Every new Buttery household is also an **Atmosphere Group**. The
[Atmosphere](https://atmosphereaccount.com/) is the open network of apps built on
the AT Protocol. The account you sign in with is an Atmosphere account. A
[Group](https://www.atmospheregroups.org/) is an account on that
network that belongs to several people instead of one. It has its own ID, its own
**handle** (a readable name, like the one you sign in with), and its own records.

So your household's recipe box and collections belong to the household, not to
whoever added them.

## Draft, household only, public

Every recipe in your box is in one of three states.

| State              | What it means                                                    | Who can see it             |
| ------------------ | ---------------------------------------------------------------- | -------------------------- |
| **Draft**          | It is only in Buttery. It has not been written to the Group.     | Your household, in Buttery |
| **Household only** | It is in your household's Group, and has no public copy.         | Members of your household  |
| **Public**         | It is a record in its author's own account, on the open network. | Anyone                     |

:::warning[Household only is not secret]

Household records are limited to members, but they are **not encrypted**. Buttery
runs the server that holds them, so Buttery can read them.

:::

## Who can see what

- **Members** see the household's recipe box, collections, shared notes, and
  favourites.
- **Everyone else** sees only what was published. They cannot see your box or your
  notes.
- **The Group's ID and handle** can be looked up by anyone, like any account on
  the network. The records inside the Group cannot.

## Publishing

Publishing a household recipe writes a new public copy to **your own** account,
not the household's. The recipe stays in your household's box.

The household note never goes into the public copy. Neither do favourites or who
added it. Publishing is hard to undo: once something is public, other people and
apps may already have it.

## Joining, leaving, and roles

- **Nobody can be added without consent.** An owner sends an invite link. You only
  join after your own account asks to.
- **Anyone can leave.** The last owner is the one exception: make someone else an
  owner first, or delete the household.
- **What you saved stays.** When a member leaves or is removed, the recipes,
  notes, and collections they added remain in the household.

A household has two roles. In Groups terms they are called admin and member.

| In Buttery | In the Group | Can                                                               |
| ---------- | ------------ | ----------------------------------------------------------------- |
| **Owner**  | admin        | Everything a member can, plus invite, rename, and manage members. |
| **Member** | member       | Read and change the household's recipe box and collections.       |

## The household's handle

Your household has a Groups handle. You pick it when you create the household,
and Buttery suggests one from the household's name. You can see it in household
settings. It **cannot be changed yet**. Changing it is planned.

## "Needs reconnecting"

To save things to the Group, Buttery signs in as the Group on the say-so of one
owner. That sign-in can stop working, for example when that owner leaves. The
household then shows **Needs reconnecting**. Any owner can press **Reconnect** in
household settings.

While it waits, you can still leave. Joining, renaming, and role changes wait
until an owner reconnects. A change that could not be written to the Group yet is
kept, and Buttery tries again later.

## Households made before Groups

Older households have no Group. Everything in them is a draft, held only in
Buttery. An owner can convert the household to a Group from household settings,
and picks its handle then.

Members are not asked to join again. Each one is added by a request from their own
account, using the sign-in they already gave Buttery. If that sign-in cannot do it
yet, they are added after they sign in again and open the household.

## Deleting a household

Deleting a household removes it from Buttery for every member, and Buttery signs
out of its Group. The Group and the records already in it are **not** erased from
the Group host.

Want the technical picture? Read
[Households on the protocol](./on-the-protocol.md).
