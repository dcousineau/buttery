---
ail: 4
title: Household layout
sidebar_position: 1.5
description: Diagrams of the record types that make a group a Buttery household, how recipes are linked into it, and how drafts work.
---

# Household layout

A Buttery household is an [Atmosphere Group](https://www.atmospheregroups.org/)
with one extra space: `recipes.buttery.household`. That space is the recipe box.

The diagrams on this page show record types and how they connect, without their
fields. For the fields, see
[Households on the protocol](./on-the-protocol.md#record-shapes).

Most boxes are named after a lexicon, the schema for a type of record or space.
The exceptions are **Group account** and **Person account**, which are accounts
on the network.

## What makes a group a household

Every Atmosphere Group starts with two spaces: `org.atgrp.meta` describes the
group, and `org.atgrp.members` says who is in it. Buttery adds the third.

```mermaid
erDiagram
    GROUP["Group account"]
    PERSON["Person account"]
    META["org.atgrp.meta"]
    MEMBERS["org.atgrp.members"]
    HOUSEHOLD["recipes.buttery.household"]
    ABOUT["org.atgrp.about"]
    CONFIG["org.atgrp.config"]
    ROLE["org.atgrp.role"]
    MEMBERSHIP["org.atgrp.membership"]
    SAVED["recipes.buttery.savedRecipe"]
    COLLECTION["recipes.buttery.collection"]

    GROUP ||--|| META : "has space"
    GROUP ||--|| MEMBERS : "has space"
    GROUP ||--|| HOUSEHOLD : "has space"
    META ||--|| ABOUT : "holds"
    META ||--|| CONFIG : "holds"
    MEMBERS ||--|{ ROLE : "holds"
    MEMBERS ||--|{ MEMBERSHIP : "holds"
    MEMBERSHIP }o--|{ ROLE : "grants"
    PERSON ||--o{ MEMBERSHIP : "is admitted by"
    HOUSEHOLD ||--o{ SAVED : "holds"
    HOUSEHOLD ||--o{ COLLECTION : "holds"
```

| Type                          | Kind   | What it does for the household                                    |
| ----------------------------- | ------ | ----------------------------------------------------------------- |
| `org.atgrp.meta`              | space  | Holds the two records that describe the group.                    |
| `org.atgrp.about`             | record | The household's name.                                             |
| `org.atgrp.config`            | record | How people join. In Buttery, each request needs approval.         |
| `org.atgrp.members`           | space  | Holds the roles and the member list.                              |
| `org.atgrp.role`              | record | One role. Buttery uses `admin` (shown as **Owner**) and `member`. |
| `org.atgrp.membership`        | record | Admits one person and lists their roles.                          |
| `recipes.buttery.household`   | space  | The recipe box. Each household has exactly one.                   |
| `recipes.buttery.savedRecipe` | record | One recipe in the box.                                            |
| `recipes.buttery.collection`  | record | An ordered list of recipes from the box.                          |

Each space also has a policy that says what each role may do there. In the
household space, owners and members can both read and change everything. All three
spaces are closed to people outside the household.

The group owns the records in the recipe box. Buttery writes them as the group,
not as the member who made the change, so they stay when that member leaves.

## How a recipe is linked into a household

A recipe is in a household when the household's space has a `savedRecipe` for it.
What that record contains depends on whether the recipe is public.

```mermaid
erDiagram
    HOUSEHOLD["recipes.buttery.household"]
    COLLECTION["recipes.buttery.collection"]
    SAVED["recipes.buttery.savedRecipe"]
    RECIPE["exchange.recipe.recipe"]
    PERSON["Person account"]

    HOUSEHOLD ||--o{ SAVED : "holds"
    HOUSEHOLD ||--o{ COLLECTION : "holds"
    COLLECTION }o--o{ SAVED : "lists"
    SAVED }o--o| RECIPE : "links to, if public"
    PERSON ||--o{ RECIPE : "publishes"
```

- **A public recipe** lives in its author's account as an
  `exchange.recipe.recipe`. The `savedRecipe` links to it. Any number of
  households can save the same public recipe, and each gets its own `savedRecipe`.
- **A household-only recipe** has no public record. The `savedRecipe` holds the
  whole recipe.

The household's note and favourite are kept on the `savedRecipe` in both cases,
so they never appear on the public recipe.

Collections list `savedRecipe` records, never public recipes directly. This keeps
the links simple when something changes:

| When you                     | The `savedRecipe`                                  | Collections             | The public recipe                  |
| ---------------------------- | -------------------------------------------------- | ----------------------- | ---------------------------------- |
| Save a public recipe         | Is created, with a link                            | No change               | No change                          |
| Publish a household recipe   | Stays, and swaps its copy of the recipe for a link | No change               | Is created in **your own** account |
| Remove a recipe from the box | Is deleted                                         | The recipe is taken out | No change                          |

## How drafts work

A draft is a recipe that exists only in Buttery's database. It has no lexicon
type because no record has been written for it, either in the group or on the
public network. Everyone in the household can read it, but only through Buttery.

Drafts come from households made before Buttery used groups. Those households have
no space to write to, so any recipe in them that isn't public is a draft. Their
unpublished collections are drafts too.

```mermaid
flowchart LR
    draft["<b>Draft</b><br/>no record"]
    household["<b>Household only</b><br/>recipes.buttery.savedRecipe"]
    public["<b>Public</b><br/>recipes.buttery.savedRecipe<br/>+ exchange.recipe.recipe"]
    new(["New recipe in a<br/>household with a group"])

    draft -- "an owner converts<br/>the household" --> household
    new -- "save" --> household
    household -- "a member<br/>publishes it" --> public
```

When an owner converts the household to a group, Buttery writes a `savedRecipe`
for every recipe in the box and a `collection` for every collection. Nobody has to
move drafts by hand, and the same people can read them afterwards.

Once a household has a group, there is no "save as draft". New recipes go straight
to the household.

A draft can also be published before the household is converted. It then has a
public `exchange.recipe.recipe`, and gets its `savedRecipe` on conversion.

### "Not yet saved to household" is not a draft

Buttery saves each change to its own database first, then writes it to the group.
If the group can't be reached, the recipe shows **Not yet saved to household**
beside its usual state. The change is safe, and Buttery tries the write again
later.

| What you see                                       | Written to the group?              | What happens next                      |
| -------------------------------------------------- | ---------------------------------- | -------------------------------------- |
| **Draft**                                          | No. The household has no group.    | An owner converts the household.       |
| **Household only**, **Not yet saved to household** | Not yet, or not the latest change. | Buttery tries again.                   |
| **Household only**                                 | Yes                                | Nothing, unless a member publishes it. |
