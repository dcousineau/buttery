---
ail: 4
title: hRecipe
sidebar_position: 3
description: Property-by-property reference for the hRecipe and h-recipe microformats vocabularies.
---

# hRecipe

Unlike JSON-LD or Microdata, microformats attach recipe semantics directly to visible HTML using ordinary `class` attributes. Removing the microformat classes leaves a clean HTML recipe page; adding them makes it machine-readable without duplicating data in a `<script>` tag.

This page covers both generations of the microformats recipe vocabulary: the original **`hrecipe`** (mf1) and **`h-recipe`** (mf2). For background on how microformats compare to Microdata, RDFa, and JSON-LD, see [the semantic web introduction](./intro.md).

## About this reference

|                    |                                                                  |
| ------------------ | ---------------------------------------------------------------- |
| **Published by**   | [microformats.org](https://microformats.org) community wiki      |
| **mf1 vocabulary** | [`hrecipe`](https://microformats.org/wiki/hrecipe), version 0.22 |
| **mf2 vocabulary** | [`h-recipe`](https://microformats.org/wiki/h-recipe)             |
| **Status**         | Draft specifications                                             |
| **Syntax**         | HTML `class` attributes (plus `rel` for tags and licenses)       |
| **Snapshot date**  | 2026-08-09                                                       |

---

## Two generations: `hrecipe` and `h-recipe` {#status}

**hRecipe** (mf1, version 0.22) was authored by Frances Berriman, Ben Ward, and Toby Inkster, edited by Thomas Lörtsch, and released into the public domain on 14 November 2008. Version 0.2 aligned class names like `fn` and `duration` with earlier microformats, 0.21 marked ingredient sub-properties experimental, and 0.22 adopted the `value-class-pattern` for accessible dates.

**h-recipe** (mf2) expresses the same vocabulary using [microformats2](https://microformats.org/wiki/microformats2) prefixed class names. Standard mf2 parsers recognize both `h-recipe` and classic `hrecipe` classes for backwards compatibility.

---

## The mf2 prefixes {#prefixes}

In microformats2, every class name carries a prefix that tells the parser how to read its value:

| Prefix | Meaning             | Parser output                                    |
| ------ | ------------------- | ------------------------------------------------ |
| `h-`   | Root object         | A typed object, e.g. `h-recipe`, `h-card`        |
| `p-`   | Plain text property | Element text content                             |
| `u-`   | URL property        | Resolved absolute URL (from `href`, `src`, etc.) |
| `dt-`  | Date/time property  | ISO-8601 date, time, or duration                 |
| `e-`   | Embedded HTML       | Both inner HTML and plain-text rendering         |

Because parsing rules live on the prefixes rather than the property names, any mf2 parser can extract `h-recipe` without recipe-specific code.

---

## Properties {#properties}

The two generations map almost one-to-one:

| mf1 `hrecipe`  | mf2 `h-recipe`   | Status in mf1 | Description                                                         |
| -------------- | ---------------- | ------------- | ------------------------------------------------------------------- |
| `hrecipe`      | `h-recipe`       | Root          | Container element wrapping the recipe.                              |
| `fn`           | `p-name`         | Required      | Recipe title.                                                       |
| `ingredient`   | `p-ingredient`   | Required (1+) | Single ingredient line (repeat once per ingredient).                |
| `yield`        | `p-yield`        | Optional      | Servings or amount produced.                                        |
| `instructions` | `e-instructions` | Optional      | Preparation steps; inner HTML is preserved.                         |
| `duration`     | `dt-duration`    | Optional (1+) | Preparation or cook time, often in ISO-8601 (`PT10M`).              |
| `photo`        | `u-photo`        | Experimental  | Recipe image URL.                                                   |
| `summary`      | `p-summary`      | Experimental  | Short description or headnote.                                      |
| `author`       | `p-author`       | Experimental  | Author name or nested [`h-card`](#nesting).                         |
| `published`    | `dt-published`   | Experimental  | Publication timestamp.                                              |
| `nutrition`    | `p-nutrition`    | Experimental  | Nutritional information as text.                                    |
| `tag`          | `p-category`     | Experimental  | Category or keyword tags (see [`rel` properties](#rel-properties)). |
| `license`      | —                | Optional      | License link using `rel="license"`.                                 |
| —              | `u-remix-of`     | Proposed      | URL of the recipe this one was adapted from.                        |

In the mf1 draft, only `fn` and at least one `ingredient` are formally required, while `photo`, `summary`, `author`, `published`, `nutrition`, and `tag` are labeled experimental (though widely used). The mf2 spec does not enforce required fields; parsers simply emit whichever properties are present.

### Ingredient sub-properties {#ingredient-parts}

Version 0.21 of `hrecipe` experimented with nested `value` and `type` classes to split an ingredient's quantity from its name (or `num` and `unit` from the `measure` draft). Neither approach saw wide adoption, so ingredients in the wild are almost always flat text strings — just like `recipeIngredient` in `schema.org/Recipe`.

### `rel`-based properties {#rel-properties}

In mf1, tags and licenses use link relations rather than class names: `rel="tag"` and `rel="license"`. For backwards compatibility, mf2 parsers also read `rel="tag"` links inside an `hrecipe` and use the last URL path segment as a `p-category` value.

---

## Example markup {#example}

Here is a minimal recipe in microformats2 (`h-recipe`):

```html
<article class="h-recipe">
  <h1 class="p-name">Grilled Cheese</h1>
  <p class="p-summary">Crisp, buttery bread and melted sharp cheddar.</p>
  <p><span class="dt-duration">PT10M</span> · <span class="p-yield">1 sandwich</span></p>

  <ul>
    <li class="p-ingredient">2 slices bread</li>
    <li class="p-ingredient">2 slices cheddar</li>
    <li class="p-ingredient">1 tbsp butter</li>
  </ul>

  <ol class="e-instructions">
    <li>Butter one side of each slice of bread.</li>
    <li>Sandwich the cheddar between the unbuttered sides.</li>
    <li>Griddle over medium heat until both sides are golden.</li>
  </ol>
</article>
```

And the same recipe in classic microformats1 (`hrecipe`):

```html
<article class="hrecipe">
  <h1 class="fn">Grilled Cheese</h1>
  <ul>
    <li class="ingredient">2 slices bread</li>
    <li class="ingredient">2 slices cheddar</li>
    <li class="ingredient">1 tbsp butter</li>
  </ul>
  <ol class="instructions">
    <li>Butter the bread, place cheese in the middle, and griddle until golden.</li>
  </ol>
</article>
```

### Nesting objects {#nesting}

Adding a root class like `h-card` to a property element nests a structured object: `<a class="p-author h-card" href="https://example.com">Dan</a>` produces a structured author card instead of a plain string.

---

## Comparison with `schema.org/Recipe` {#versus}

| Concept    | mf2 `h-recipe`   | `schema.org/Recipe`                   |
| ---------- | ---------------- | ------------------------------------- |
| Name       | `p-name`         | `name`                                |
| Ingredient | `p-ingredient`   | `recipeIngredient`                    |
| Method     | `e-instructions` | `recipeInstructions`                  |
| Yield      | `p-yield`        | `recipeYield`                         |
| Duration   | `dt-duration`    | `prepTime` / `cookTime` / `totalTime` |

`h-recipe` covers the core dozen properties needed to display or syndicate a recipe. [`schema.org/Recipe`](./schema-org-recipe.md) is much larger, splitting durations into three fields and inheriting dozens of properties from `HowTo`, `CreativeWork`, and `Thing`.

---

## Trade-offs and support {#consequences}

- **No drift between data and display.** Because the property value and the rendered text are the same DOM node, the structured data never contradicts the visible page.
- **Shared `class` namespace.** Using `class` for both styling and data means a CSS refactor can accidentally strip microformat classes if authors aren't careful.
- **DOM-bound structure.** Nested objects must match the visual hierarchy of the HTML document, whereas JSON-LD can structure data independently of page layout.
- **Ecosystem support.** Major search engines require `schema.org/Recipe` (via JSON-LD, Microdata, or RDFa) for rich search results and do not index `h-recipe`. `h-recipe` is primarily used across the [IndieWeb](https://indieweb.org) for personal publishing, feed readers, and cross-site syndication. Buttery's importer supports both `h-recipe` and `hrecipe` alongside `schema.org/Recipe`.

> **Upstream specs:** See the [hrecipe](https://microformats.org/wiki/hrecipe) and [h-recipe](https://microformats.org/wiki/h-recipe) pages on the microformats wiki for the canonical draft specifications.
