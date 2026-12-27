---
ail: 4
title: Lexicons
sidebar_position: 1
description: Field-by-field reference for the recipe.exchange lexicons Buttery reads and writes on the Atmosphere, plus where live network records differ from the published schema.
---

# recipe.exchange lexicons

Buttery stores your published recipes on the Atmosphere (the open network built on the [AT Protocol](https://atproto.com)) in your own [Atmosphere account](https://atmosphereaccount.com/), using portable records under the **`exchange.recipe.*`** namespace. Any app that speaks these lexicons can read and write the same records. If you leave Buttery, your public recipes stay in your account.

Recipes kept **household only** or saved as **drafts** are not written to these records. See [Households on the protocol](../households/on-the-protocol.md).

This page documents those record types, their fields, and where **live records on the network differ from the published schema**. For other apps using these schemas, see the [ecosystem page](./ecosystem.md).

## About this reference

|                          |                                                              |
| ------------------------ | ------------------------------------------------------------ |
| **Namespace**            | `exchange.recipe.*`                                          |
| **Published by**         | `did:plc:4cx7ts7lqgjtsfquo53qo3sz`                           |
| **Upstream reference**   | [recipe.exchange/lexicons](https://recipe.exchange/lexicons) |
| **Discovery**            | `_lexicon.recipe.exchange` DNS TXT record                    |
| **Schema snapshot date** | 2026-08-01                                                   |

`recipe.exchange` is an open, third-party lexicon maintained by its own authors at [recipe.exchange/lexicons](https://recipe.exchange/lexicons). The tables below reflect the schema published on the network as of 2026-08-01.

### Schema.org lineage {#schema-org-lineage}

Most field names on `exchange.recipe.recipe` come directly from [schema.org `Recipe`](../microformats/schema-org-recipe.md): `name`, `text`, `keywords`, `cookTime`, `prepTime`, `totalTime`, `recipeYield`, `nutrition`, `cookingMethod`, `recipeCuisine`, `recipeCategory`, and `suitableForDiet`. The [`#nutrition`](#nutrition) object likewise borrows its field names from schema.org's `NutritionInformation`.

Two fields differ from modern schema.org:

- `ingredients` and `instructions` use schema.org's older property names (modern schema.org uses `recipeIngredient` and `recipeInstructions`).
- `instructions` is a flat `string[]`, whereas schema.org allows [four different shapes](../microformats/schema-org-recipe.md#in-practice) for steps. Importing a schema.org recipe into `exchange.recipe.recipe` requires flattening those steps into strings.

## Record types

| Lexicon                                     | Kind               | Scope      | Supported in Buttery |
| ------------------------------------------- | ------------------ | ---------- | -------------------- |
| [`exchange.recipe.recipe`](#recipe)         | record             | recipe     | Yes                  |
| [`exchange.recipe.collection`](#collection) | record             | collection | Yes                  |
| [`exchange.recipe.profile`](#profile)       | record             | account    | Not yet              |
| [`exchange.recipe.defs`](#defs)             | shared definitions | —          | Yes                  |

---

## `exchange.recipe.recipe` {#recipe}

> A single recipe record.

**Required fields:** `name`, `text`, `ingredients`, `instructions`, `createdAt`, `updatedAt`.

| Field             | Type                               | Required | Description                                                     |
| ----------------- | ---------------------------------- | -------- | --------------------------------------------------------------- |
| `name`            | string                             | Yes      | Recipe title, up to 255 characters.                             |
| `text`            | string                             | Yes      | Description or headnote, up to 3000 characters.                 |
| `ingredients`     | string[]                           | Yes      | Ingredient lines, each up to 500 characters.                    |
| `instructions`    | string[]                           | Yes      | Ordered steps, each up to 1000 characters.                      |
| `createdAt`       | datetime                           | Yes      | ISO-8601 timestamp.                                             |
| `updatedAt`       | datetime                           | Yes      | ISO-8601 timestamp.                                             |
| `embed`           | [`#imagesEmbed`](#images-embed)    |          | Up to 4 photos.                                                 |
| `keywords`        | string[]                           |          | Free-form tags, each up to 64 characters.                       |
| `cookTime`        | string                             |          | ISO-8601 duration, e.g. `"PT30M"` (see [wire notes](#network)). |
| `prepTime`        | string                             |          | ISO-8601 duration.                                              |
| `totalTime`       | string                             |          | ISO-8601 duration.                                              |
| `recipeYield`     | string                             |          | Yield or servings as free text (e.g. `"4 servings"`).           |
| `nutrition`       | [`#nutrition`](#nutrition)         |          | Per-serving nutrition facts.                                    |
| `attribution`     | one of [attribution](#attribution) |          | Source attribution.                                             |
| `cookingMethod`   | string                             |          | Open enum — see [`cookingMethod*`](#tokens).                    |
| `recipeCuisine`   | string                             |          | Open enum — see [`cuisine*`](#tokens).                          |
| `recipeCategory`  | string                             |          | Open enum — see [`category*`](#tokens).                         |
| `suitableForDiet` | string[]                           |          | Open enum values — see [`diet*`](#tokens).                      |

### Nested shapes

#### `#nutrition` {#nutrition}

Per-serving nutrition. All fields are optional:

| Field                 | Type    | Notes                                     |
| --------------------- | ------- | ----------------------------------------- |
| `calories`            | integer | Whole number.                             |
| `fatContent`          | string  | Decimal serialized as text, e.g. `"5.0"`. |
| `proteinContent`      | string  | Decimal serialized as text.               |
| `carbohydrateContent` | string  | Decimal serialized as text.               |

#### `#image` {#image}

Uploaded photo record:

| Field         | Type                                                                                  | Required | Notes                        |
| ------------- | ------------------------------------------------------------------------------------- | -------- | ---------------------------- |
| `image`       | blob                                                                                  | Yes      | Any `image/*`, up to 1 MB.   |
| `alt`         | string                                                                                | Yes      | Alt text for accessibility.  |
| `aspectRatio` | [`app.bsky.embed.defs#aspectRatio`](https://atproto.com/lexicons/app-bsky-embed-defs) |          | Shared atproto aspect ratio. |

#### `#imagesEmbed` {#images-embed}

An object containing up to 4 [`#image`](#image) items, stored on [`recipe.embed`](#recipe).

#### `#viewImage` / `#view` {#view-image}

The hydrated image representation returned by read views: each photo has `thumb` and `fullsize` CDN URLs, `alt` text, and an optional `aspectRatio`. You write photos as blobs ([`#image`](#image)) and read them back as URLs.

---

## `exchange.recipe.collection` {#collection}

> A named, ordered list of recipes.

**Required fields:** `name`, `createdAt`, `updatedAt`.

| Field       | Type                                                           | Required | Description                                   |
| ----------- | -------------------------------------------------------------- | -------- | --------------------------------------------- |
| `name`      | string                                                         | Yes      | Collection title, up to 100 characters.       |
| `createdAt` | datetime                                                       | Yes      | ISO-8601 timestamp.                           |
| `updatedAt` | datetime                                                       | Yes      | ISO-8601 timestamp.                           |
| `text`      | string                                                         |          | Description, up to 1000 characters.           |
| `recipes`   | [`strongRef`](https://atproto.com/lexicons/com-atproto-repo)[] |          | References (`uri` + `cid`) to recipe records. |

---

## `exchange.recipe.profile` {#profile}

> Public profile for a `recipe.exchange` account (record key `self`).

**Required fields:** `createdAt`, `profileType`.

| Field          | Type                   | Required | Description                                         |
| -------------- | ---------------------- | -------- | --------------------------------------------------- |
| `profileType`  | string                 | Yes      | [`profileType*`](#tokens) — personal or business.   |
| `createdAt`    | datetime               | Yes      | ISO-8601 timestamp.                                 |
| `updatedAt`    | datetime               |          | ISO-8601 timestamp.                                 |
| `about`        | string                 |          | Bio, up to 2000 characters.                         |
| `email`        | string                 |          | Up to 255 characters.                               |
| `phone`        | string                 |          | Up to 20 characters.                                |
| `links`        | [`#link`](#link)[]     |          | Up to 5 links.                                      |
| `address`      | [`#address`](#address) |          | Postal address.                                     |
| `businessType` | string                 |          | [`businessType*`](#tokens) — for business profiles. |

#### `#link` {#link}

`title` (up to 100 characters) and `url` — both required.

#### `#address` {#address}

Optional `city`, `state`, `country`, `street1`, `street2`, `postalCode`, plus `latitude` and `longitude` carried as strings.

---

## `exchange.recipe.defs` {#defs}

Shared definitions used across the record types: open enum tokens and attribution unions.

### Tokens {#tokens}

All token groups are **open enums**. Records on the network may contain custom strings outside the published token list, so consumers should handle unknown values gracefully:

| Group             | Prefix             | Count | Used by                             |
| ----------------- | ------------------ | ----- | ----------------------------------- |
| Cuisines          | `cuisine*`         | ~45   | [`recipe.recipeCuisine`](#recipe)   |
| Categories        | `category*`        | ~20   | [`recipe.recipeCategory`](#recipe)  |
| Cooking methods   | `cookingMethod*`   | ~13   | [`recipe.cookingMethod`](#recipe)   |
| Diets             | `diet*`            | ~14   | [`recipe.suitableForDiet`](#recipe) |
| Licenses          | `license*`         | 6     | [attribution](#attribution)         |
| Business types    | `businessType*`    | ~21   | [`profile.businessType`](#profile)  |
| Profile types     | `profileType*`     | 2     | [`profile.profileType`](#profile)   |
| Publication types | `publicationType*` | 2     | [attribution](#attribution)         |

### Attribution {#attribution}

A recipe's `attribution` is a union of six shapes describing its source:

| Shape                     | Required fields    | Source type                                                |
| ------------------------- | ------------------ | ---------------------------------------------------------- |
| `#attributionOriginal`    | `license`          | Original recipe (with a [`license*`](#tokens) token).      |
| `#attributionPerson`      | `name`             | A person (family member, friend, chef).                    |
| `#attributionWebsite`     | `name`, `url`      | A website or blog.                                         |
| `#attributionPublication` | `title`, `author`  | A book or magazine (optional `isbn`, `page`, `publisher`). |
| `#attributionShow`        | `title`, `network` | A TV or streaming show (optional `airDate`, `episode`).    |
| `#attributionProduct`     | `brand`, `name`    | A product package or label (optional `upc`).               |

---

## Wire behavior vs. the published schema {#network}

Because `exchange.recipe.*` predates stricter Lexicon 0.4.0 validators, live data on the network has a few quirks worth knowing before you write a parser:

- **Durations are plain strings.** `cookTime`, `prepTime`, and `totalTime` use ISO-8601 duration syntax (`"PT30M"`), but travel as unvalidated strings.
- **Decimals are strings.** Lexicon records do not have a floating-point primitive, so nutrition macros (`"5.0"`) and coordinates travel as strings. `calories` is the only integer.
- **Photos write as blobs and read as URLs.** Writes send an [`#image`](#image) blob reference; reads from hydrated views return [`#viewImage`](#view-image) CDN URLs (`thumb` and `fullsize`).
- **Loose string formats.** Several fields that represent emails, dates, or numbers are typed as plain strings on the wire. Parse defensively.
- **Open enums.** Cuisine, category, cooking method, and diet fields accept arbitrary strings alongside known tokens. Do not reject a record for an unrecognized enum value.

## How Buttery uses these records

When you publish a recipe or public collection in Buttery, it writes an `exchange.recipe.recipe` or `exchange.recipe.collection` record to your PDS. Buttery also sweeps the network to index public recipes so you can search and save them into your household box.
