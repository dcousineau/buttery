---
ail: 4
title: Households on the protocol
sidebar_position: 2
description: The records behind a Buttery household — an entity diagram, where each piece of data lives, record shapes, and how saving and joining work.
---

# Households on the protocol

This page is for people who want to know which records make up a household, and
where they are kept. For the plain version, see
[Households and Groups](./households.md).

## Words used here

- **Record** — one piece of data on the [AT Protocol](https://atproto.com), such
  as a recipe.
- **Lexicon** — the schema for a kind of record. Its name looks like
  `recipes.buttery.savedRecipe`.
- **DID** — the permanent ID of an account.
- **Repo** — the collection of records an account owns.
- **PDS** — the server that holds a person's repo.
- **Space** — a set of records that only certain accounts may read.
- **[Atmosphere Group](https://www.atmospheregroups.org/)** — a shared account
  with members and roles. Its records under `org.atgrp.*` describe the Group
  itself.
- **Group host** — the server that holds a Group. Buttery runs one.
- **Blob** — a file, such as a photo, that a record points to.

## How the records fit together

A Group has members and one household space. The space holds saved recipes and
collections. A collection lists saved recipes. A saved recipe may point to a
public recipe in someone's own repo.

### The Group and its members

```mermaid
erDiagram
    PERSON["Person"] {
        did did "their account"
        string handle
    }
    GROUP["Group (the household)"] {
        did did
        string handle
    }
    ABOUT["org.atgrp.about"] {
        string displayName "the household name"
    }
    CONFIG["org.atgrp.config"] {
        string joinPolicy "approval"
    }
    MEMBERSHIP["org.atgrp.membership"] {
        did rkey "the member's DID"
        string roles "member, or admin and member"
        datetime createdAt
    }
    SPACE["recipes.buttery.household (space)"] {
        string skey "self"
    }

    GROUP ||--|| ABOUT : "is described by"
    GROUP ||--|| CONFIG : "is configured by"
    GROUP ||--|{ MEMBERSHIP : "admits"
    PERSON ||--o{ MEMBERSHIP : "is named by"
    GROUP ||--|| SPACE : "owns"
```

### The recipe box

```mermaid
erDiagram
    SPACE["recipes.buttery.household (space)"] {
        string skey "self"
    }
    COLLECTION["recipes.buttery.collection"] {
        string rkey
        string name
        string description
        array items "savedRecipe, addedBy, addedAt"
        datetime updatedAt
    }
    SAVED["recipes.buttery.savedRecipe"] {
        tid rkey
        strongRef source "optional public recipe"
        object recipe "optional recipe fields"
        string note
        boolean favorite
        did addedBy
        datetime createdAt
        datetime updatedAt
    }
    PERSON["Person"] {
        did did "their account"
        string handle
    }
    PUBLIC["exchange.recipe.recipe"] {
        string uri
        string name
        array ingredients
        array instructions
    }

    SPACE ||--o{ SAVED : "holds"
    SPACE ||--o{ COLLECTION : "holds"
    COLLECTION }o--o{ SAVED : "lists by record key"
    SAVED }o--o| PUBLIC : "source"
    PERSON ||--o{ PUBLIC : "publishes"
```

The host also keeps an `org.atgrp.role` record for each role, and a policy on each
space that says what each role may do.

## Where each thing lives

There are three places. Only the first is public.

```mermaid
flowchart TB
    subgraph public["Public network: people's own servers"]
        identity["Each person's identity"]
        recipe["exchange.recipe.recipe"]
        pubcol["exchange.recipe.collection"]
    end
    subgraph host["Buttery's group host: members only, not encrypted"]
        group["Group ID and handle (publicly resolvable)"]
        org["org.atgrp.* records"]
        space["Household space"]
        saved["recipes.buttery.savedRecipe"]
        col["recipes.buttery.collection"]
        blobs["Photos (blobs)"]
        group --> org
        group --> space
        space --> saved
        space --> col
        col --> saved
        saved --> blobs
    end
    subgraph db["Buttery's database: outside the protocol"]
        index["Index of the records above"]
        only["Drafts, meal plans, grocery list, labels"]
        ops["Invite links, sessions, pending writes"]
    end
    saved -- "source" --> recipe
    host -. "indexed by" .-> index
    public -. "indexed by" .-> index
```

| Where                    | What is there                                                                                                                                                                                | Who can read it                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Public network**       | Each person's identity, `exchange.recipe.recipe`, and public `exchange.recipe.collection` records, in people's own repos on their own servers.                                               | Anyone                                                |
| **Buttery's group host** | The Group's `org.atgrp.*` records (about, config, roles, membership), the household space, `savedRecipe` and `collection` records, and photo blobs.                                          | Household members, and whoever runs the host          |
| **Buttery's database**   | An index of everything above. Also things that never leave Buttery: drafts, meal plans, the grocery list, allergen and diet labels, invite links, sign-in sessions, and writes not yet sent. | Buttery, which shows each household only its own data |

Two things to note:

- The group host limits who can read. It does **not** encrypt. Whoever runs it can
  read the records, and Buttery runs it.
- The Group's ID and handle are public, like any account's. The household's name
  and records are inside the Group.

Buttery's database also holds its own copy of household photos, which is what the
app shows.

## Record shapes

### `recipes.buttery.savedRecipe` {#saved-recipe}

One record for each recipe in the household's box. It is keyed by a TID, a
time-based record key.

| Field                    | What it holds                                                               |
| ------------------------ | --------------------------------------------------------------------------- |
| `source`                 | A link (URI and content hash) to a public `exchange.recipe.recipe` record.  |
| `recipe`                 | Recipe fields held by the household. Every field is optional in the schema. |
| `note`                   | The household's shared note.                                                |
| `favorite`               | Whether the household marked it a favourite.                                |
| `addedBy`                | The DID of the person who added it.                                         |
| `createdAt`, `updatedAt` | Timestamps. These two are required.                                         |

`source` and `recipe` together say what kind of recipe it is:

| `source` | `recipe` | Meaning                                                                                 |
| -------- | -------- | --------------------------------------------------------------------------------------- |
| set      | absent   | A public recipe, saved as it is.                                                        |
| set      | set      | A public recipe with household changes: each field in `recipe` replaces the public one. |
| absent   | set      | A household-only recipe. `recipe` is the whole recipe.                                  |

The record format allows the middle case, but Buttery has no screen for making
such changes yet. A household-only recipe's photo goes in the record as a blob.
Photos over 1 MB are left out of the record.

### `recipes.buttery.collection` {#collection}

A named, ordered list of recipes from the box.

| Field                    | What it holds                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| `name`                   | Required.                                                                                           |
| `description`            | Optional.                                                                                           |
| `items`                  | Each item has `savedRecipe` (a record key in the same space), and optional `addedBy` and `addedAt`. |
| `createdAt`, `updatedAt` | `updatedAt` is required.                                                                            |

Items point at saved recipes, not at public recipes. So publishing a recipe never
changes a collection.

### Addresses

A space has its own kind of address, and each record sits under it:

```text
at:space/<group did>/recipes.buttery.household/self
<space address>/<group did>/recipes.buttery.savedRecipe/<record key>
```

The repo in the second line is the Group's. Members write **as the Group**, never
into the space under their own name. That is why a member who leaves takes nothing
with them.

## Save a recipe to the household

Buttery records the change in its database first, then writes to the Group. If the
host cannot be reached, nothing is lost.

```mermaid
sequenceDiagram
    actor M as Member
    participant B as Buttery
    participant D as Buttery database
    participant H as Group host
    M->>B: Save recipe
    B->>D: Save it, and note that a write is owed
    B->>H: Write savedRecipe as the Group
    alt The host accepts it
        H-->>B: Done
        B->>D: Mark as written
        B-->>M: Saved to the household
    else The host cannot be written to
        B-->>M: Saved, not yet written to the household
        Note over B,H: Buttery tries again later
    end
```

Publishing is a separate step. The member's own account creates a public
`exchange.recipe.recipe`. Then the same `savedRecipe` gains `source` and loses
`recipe`. The note and favourite are never copied to the public record.

## Join by invite link

The invite link is Buttery's. The membership is the Group's. A person only joins
after their own account asks to.

```mermaid
sequenceDiagram
    actor O as Owner
    actor J as Person invited
    participant B as Buttery
    participant H as Group host
    O->>B: Create invite link
    O-->>J: Send the link
    J->>B: Open the link and accept
    B->>H: org.atgrp.requestJoin, from the person's account
    H-->>B: Pending
    B->>H: Write org.atgrp.membership as the Group
    H-->>B: Admitted
    B-->>J: You are in the household
```

A request to join from someone without a valid invite stays pending. Buttery does
not admit it.

Leaving is one call, `org.atgrp.leaveGroup`, from the person's own account. The
records in the household space stay.
