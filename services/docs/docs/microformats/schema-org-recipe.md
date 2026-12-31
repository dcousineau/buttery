---
ail: 4
title: schema.org/Recipe
sidebar_position: 2
description: Reference for schema.org/Recipe — its type hierarchy, direct and inherited properties, and how recipe markup behaves in the wild.
---

# schema.org/Recipe

When you paste a recipe URL into Buttery and get back a title, ingredients, steps, cook time, and photo, [`schema.org/Recipe`](https://schema.org/Recipe) is almost always where that data came from. Because major search engines use it to render rich recipe cards, nearly every food blog and recipe publisher on the web emits it.

This page covers the `Recipe` type hierarchy, its direct and inherited properties, and the real-world quirks parsers run into. For background on JSON-LD, Microdata, and RDFa, see [the semantic web introduction](./intro.md). For the HTML-class alternative, see [hRecipe](./hrecipe.md).

## About this reference

|                        |                                                                 |
| ---------------------- | --------------------------------------------------------------- |
| **Canonical URL**      | [`https://schema.org/Recipe`](https://schema.org/Recipe)        |
| **Type hierarchy**     | `Thing` → `CreativeWork` → `HowTo` → `Recipe`                   |
| **Published by**       | [schema.org](https://schema.org) (Bing, Google, Yahoo!, Yandex) |
| **Supported syntaxes** | JSON-LD (most common), Microdata, RDFa                          |
| **Vocabulary version** | schema.org 30.0                                                 |

---

## Type hierarchy {#hierarchy}

In schema.org, `Recipe` sits four levels deep:

| Level | Type           | Properties contributed                                              |
| ----- | -------------- | ------------------------------------------------------------------- |
| 1     | `Thing`        | `name`, `description`, `image`, `url`, `identifier`, `sameAs`.      |
| 2     | `CreativeWork` | Authorship, publication dates, licensing, ratings, video, keywords. |
| 3     | `HowTo`        | Steps, supplies, tools, durations, yield, estimated cost.           |
| 4     | `Recipe`       | Food-specific properties: ingredients, cuisine, nutrition, diet.    |

Historically, `Recipe` existed before `HowTo`. When schema.org **version 3.3 (14 August 2017)** introduced `HowTo`, it generalized `Recipe` and slotted `HowTo` above it in the hierarchy. As a result, several `Recipe` properties are formal sub-properties of `HowTo` fields:

| `Recipe` property    | `HowTo` super-property | Meaning                           |
| -------------------- | ---------------------- | --------------------------------- |
| `cookTime`           | `performTime`          | Active cooking or execution time. |
| `recipeYield`        | `yield`                | Quantity or servings produced.    |
| `recipeIngredient`   | `supply`               | Items consumed while making it.   |
| `recipeInstructions` | `step`                 | Ordered preparation steps.        |

Both forms are valid. Publishers almost always emit the `recipe*` names, and parsers should accept both.

## Syntaxes in the wild {#publishing}

Most sites publish `Recipe` data as a `<script type="application/ld+json">` block in `<head>`, which CMS plugins can output without touching page templates. Older or hand-coded templates often use Microdata (`itemscope`, `itemtype`, `itemprop`) directly on the HTML elements. See [Three syntaxes, one vocabulary](./intro.md#syntaxes) for examples of each.

---

## Properties defined on `Recipe` {#recipe-properties}

`Recipe` defines nine properties of its own:

| Property             | Expected type                       | Description                                                                                                                  |
| -------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `recipeIngredient`   | `ItemList`, `PropertyValue`, `Text` | Ingredient lines with quantities. In practice, almost always an array of strings (`"2 slices sourdough"`).                   |
| `recipeInstructions` | `CreativeWork`, `ItemList`, `Text`  | Preparation steps — a string, an array of strings, or `HowToStep` / `HowToSection` objects. See [in practice](#in-practice). |
| `recipeYield`        | `QuantitativeValue`, `Text`         | Amount produced: `"4 servings"`, `"one 9-inch loaf"`, `"12"`.                                                                |
| `cookTime`           | `Duration`                          | Active cooking time as an ISO-8601 duration (`PT30M`).                                                                       |
| `recipeCategory`     | `Text`                              | Course or dish type (`"appetizer"`, `"entree"`, `"dessert"`). Uncontrolled text.                                             |
| `recipeCuisine`      | `Text`                              | Culinary tradition (`"French"`, `"Ethiopian"`). Uncontrolled text.                                                           |
| `cookingMethod`      | `Text`                              | Cooking technique (`"Frying"`, `"Steaming"`). Uncontrolled text, rarely populated.                                           |
| `nutrition`          | `NutritionInformation`              | Structured per-serving nutrition facts. See [nutrition](#nutrition).                                                         |
| `suitableForDiet`    | `RestrictedDiet`, `Diet`            | Dietary restriction met by the recipe.                                                                                       |

### Superseded on `Recipe` {#superseded}

| Property      | Expected type | Status                                                                                                    |
| ------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| `ingredients` | `Text`        | **Superseded by `recipeIngredient`.** Still valid and emitted by older templates; parsers must read both. |

### The `RestrictedDiet` enumeration {#restricted-diet}

`suitableForDiet` is the only `Recipe` property with a controlled enumeration:

`DiabeticDiet`, `GlutenFreeDiet`, `HalalDiet`, `HinduDiet`, `KosherDiet`, `LowCalorieDiet`, `LowFatDiet`, `LowLactoseDiet`, `LowSaltDiet`, `VeganDiet`, `VegetarianDiet` (typically written as full URLs like `https://schema.org/VeganDiet`).

Common tags like dairy-free, nut-free, keto, and pescatarian are not in `RestrictedDiet`; publishers usually put those in `keywords` instead.

---

## Inherited from `HowTo` {#howto-properties}

| Property        | Expected type                                       | Description                                                              |
| --------------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
| `prepTime`      | `Duration`                                          | Preparation time before cooking starts (ISO-8601).                       |
| `totalTime`     | `Duration`                                          | Total time including prep and cooking (ISO-8601).                        |
| `performTime`   | `Duration`                                          | General form of `cookTime`.                                              |
| `yield`         | `QuantitativeValue`, `Text`                         | General form of `recipeYield`.                                           |
| `step`          | `CreativeWork`, `HowToSection`, `HowToStep`, `Text` | General form of `recipeInstructions`.                                    |
| `supply`        | `HowToSupply`, `Text`                               | General form of `recipeIngredient` (items consumed).                     |
| `tool`          | `HowToTool`, `Text`                                 | Kitchen equipment used but not consumed (e.g. a skillet or thermometer). |
| `estimatedCost` | `MonetaryAmount`, `Text`                            | Estimated ingredient cost.                                               |

| Superseded | Expected type                      | Status                                                            |
| ---------- | ---------------------------------- | ----------------------------------------------------------------- |
| `steps`    | `CreativeWork`, `ItemList`, `Text` | **Superseded by `step`.** Introduced in v3.3 and quickly renamed. |

Note that schema.org has no `recipeEquipment` property; kitchen gear uses `tool`.

### Step and supply types {#step-types}

| Type           | Description                                                                   |
| -------------- | ----------------------------------------------------------------------------- |
| `HowToStep`    | A single instruction step (`text`, optional `name`, `url`, `image`, `video`). |
| `HowToSection` | A named group of steps (`name` + `itemListElement` array of `HowToStep`s).    |
| `HowToSupply`  | A structured ingredient or supply with an optional `requiredQuantity`.        |
| `HowToTool`    | A structured piece of equipment.                                              |

## Inherited from `CreativeWork` and `Thing` {#inherited}

Of the hundred-plus properties on `CreativeWork` and `Thing`, these are the ones commonly found on recipes:

| Property           | Defined on     | Expected type                    | Description                                                   |
| ------------------ | -------------- | -------------------------------- | ------------------------------------------------------------- |
| `name`             | `Thing`        | `Text`                           | Recipe title.                                                 |
| `description`      | `Thing`        | `Text`, `TextObject`             | Summary or headnote.                                          |
| `image`            | `Thing`        | `ImageObject`, `URL`             | Dish photo (string URL, array of URLs, or `ImageObject`).     |
| `url`              | `Thing`        | `URL`                            | Canonical URL of the recipe page.                             |
| `sameAs`           | `Thing`        | `URL`                            | Equivalent URL identifying the same recipe elsewhere.         |
| `author`           | `CreativeWork` | `Person`, `Organization`         | Recipe author.                                                |
| `publisher`        | `CreativeWork` | `Person`, `Organization`         | Site or publication name.                                     |
| `datePublished`    | `CreativeWork` | `Date`, `DateTime`               | Original publication date.                                    |
| `dateModified`     | `CreativeWork` | `Date`, `DateTime`               | Last modified date.                                           |
| `keywords`         | `CreativeWork` | `DefinedTerm`, `Text`, `URL`     | Tags (often a comma-separated string rather than an array).   |
| `aggregateRating`  | `CreativeWork` | `AggregateRating`                | Average star rating and review count.                         |
| `review`           | `CreativeWork` | `Review`                         | User reviews.                                                 |
| `video`            | `CreativeWork` | `Clip`, `VideoObject`            | Embedded video.                                               |
| `inLanguage`       | `CreativeWork` | `Language`, `Text`               | BCP 47 language code.                                         |
| `license`          | `CreativeWork` | `CreativeWork`, `URL`            | Content license.                                              |
| `isBasedOn`        | `CreativeWork` | `CreativeWork`, `Product`, `URL` | Source recipe this one was adapted from.                      |
| `mainEntityOfPage` | `Thing`        | `CreativeWork`, `URL`            | Indicates that the recipe is the primary subject of the page. |

## Nutrition {#nutrition}

`nutrition` takes a `NutritionInformation` object with up to twelve properties:

| Property                | Expected type | Description               |
| ----------------------- | ------------- | ------------------------- |
| `servingSize`           | `Text`        | Serving size description. |
| `calories`              | `Energy`      | Calories per serving.     |
| `fatContent`            | `Mass`        | Total fat.                |
| `saturatedFatContent`   | `Mass`        | Saturated fat.            |
| `unsaturatedFatContent` | `Mass`        | Unsaturated fat.          |
| `transFatContent`       | `Mass`        | Trans fat.                |
| `cholesterolContent`    | `Mass`        | Cholesterol.              |
| `carbohydrateContent`   | `Mass`        | Total carbohydrates.      |
| `fiberContent`          | `Mass`        | Dietary fiber.            |
| `sugarContent`          | `Mass`        | Sugars.                   |
| `proteinContent`        | `Mass`        | Protein.                  |
| `sodiumContent`         | `Mass`        | Sodium.                   |

`Energy` and `Mass` values are strings that include their units (`"240 calories"`, `"9 g"`), so consumers must parse the numeric value out of the text.

---

## Example markup {#example}

A minimal `Recipe` in JSON-LD:

```html
<script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Recipe",
    "name": "Grilled Cheese",
    "recipeYield": "1 sandwich",
    "cookTime": "PT6M",
    "recipeIngredient": ["2 slices bread", "2 slices cheddar", "1 tbsp butter"],
    "recipeInstructions": [
      { "@type": "HowToStep", "text": "Butter one side of each slice of bread." },
      { "@type": "HowToStep", "text": "Sandwich the cheese between the unbuttered sides." },
      { "@type": "HowToStep", "text": "Griddle over medium heat until golden on both sides." }
    ]
  }
</script>
```

The same recipe annotated inline with Microdata:

```html
<div itemscope itemtype="https://schema.org/Recipe">
  <h1 itemprop="name">Grilled Cheese</h1>
  <p>Makes <span itemprop="recipeYield">1 sandwich</span> in <meta itemprop="cookTime" content="PT6M" /> 6 minutes.</p>
  <ul>
    <li itemprop="recipeIngredient">2 slices bread</li>
    <li itemprop="recipeIngredient">2 slices cheddar</li>
    <li itemprop="recipeIngredient">1 tbsp butter</li>
  </ul>
  <ol itemprop="recipeInstructions">
    <li>Butter one side of each slice of bread.</li>
    <li>Sandwich the cheese between the unbuttered sides.</li>
    <li>Griddle over medium heat until golden on both sides.</li>
  </ol>
</div>
```

Because `cookTime` expects an ISO-8601 duration (`PT6M`) while the visible text reads "6 minutes", the Microdata example has to hide the machine value on an empty `<meta>` tag.

---

## What parsers encounter in the wild {#in-practice}

Real-world recipe markup varies widely. If you are writing a parser, expect all of the following:

- **`recipeInstructions` arrives in four shapes:** a single block of text, an array of strings, an array of `HowToStep` objects, or an array of `HowToSection` objects each containing its own `itemListElement` array of steps.
- **`recipeYield` is unstructured text:** `"4 servings"`, `"4-6"`, `"Serves 4"`, `"12 cookies"`, and `"4"` all appear in the wild. Sometimes an array of two strings (`["4", "4 servings"]`) is emitted.
- **Durations are often malformed:** alongside valid ISO-8601 strings (`"PT30M"`), sites emit `"30 min"`, `"PT30"`, `"0:30"`, bare numbers, or `"P30M"` (which technically means 30 months, not 30 minutes).
- **Keywords are usually a single comma-separated string** (`"quick, dinner, vegetarian"`) even when consumers expect an array.
- **HTML entities and tags leak into JSON-LD strings:** CMS plugins frequently dump raw HTML (`&amp;`, `&#8217;`, `<p>`) inside JSON-LD `text` and `description` fields.
- **`@graph` wrappers and type arrays:** WordPress SEO plugins typically wrap the page's entities in a top-level `@graph` array, and `@type` may be an array (`["Recipe", "NewsArticle"]`) rather than a string.

---

## Further reading {#further-reading}

- [`schema.org/Recipe`](https://schema.org/Recipe) — Official type definition and examples.
- [`schema.org/HowTo`](https://schema.org/HowTo) — Parent type defining steps, supplies, tools, and durations.
- [schema.org release history](https://schema.org/docs/releases.html) — Changelog of vocabulary versions.
- [hRecipe](./hrecipe.md) — The microformats recipe vocabulary.
