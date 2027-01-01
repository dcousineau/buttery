---
ail: 4
title: Open Food Facts
sidebar_position: 1
description: How Buttery uses the Open Food Facts ingredients taxonomy to classify groceries and group your shopping list by aisle.
---

# Open Food Facts

[Open Food Facts](https://world.openfoodfacts.org/) is a volunteer-built, open database of food products covering millions of items across more than a hundred countries. Run by a non-profit, its data is freely available under open licenses.

> **Support Open Food Facts.** Every time Buttery sorts your shopping list by aisle or merges duplicate ingredients, their taxonomy does the work.
> **[Donate to Open Food Facts](https://world.openfoodfacts.org/donate-to-open-food-facts)** to help keep the dataset open.

## Links

|                      |                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| **Database**         | [world.openfoodfacts.org](https://world.openfoodfacts.org/)                                           |
| **Donate**           | [Support the project](https://world.openfoodfacts.org/donate-to-open-food-facts)                      |
| **Data & licensing** | [Exports, dumps, and terms](https://world.openfoodfacts.org/data)                                     |
| **Developer docs**   | [openfoodfacts.github.io](https://openfoodfacts.github.io/openfoodfacts-server/)                      |
| **Wiki**             | [wiki.openfoodfacts.org](https://wiki.openfoodfacts.org/)                                             |
| **Taxonomies**       | [`taxonomies/` on GitHub](https://github.com/openfoodfacts/openfoodfacts-server/tree/main/taxonomies) |

## What they publish

Open Food Facts is best known for **product data** — barcodes, brands, ingredient lists, nutrition facts, allergens, Nutri-Score and NOVA ratings, and packaging photos, available via a JSON API and bulk data dumps.

Alongside product records, they maintain hierarchical **taxonomies**: controlled vocabularies for ingredients, allergens, additives, categories, and labels, complete with canonical IDs, synonyms, and translations.

## How Buttery uses it

Buttery uses one file from their repository: **`taxonomies/food/ingredients.txt`**, which contains roughly 5,600 ingredient entries (around 4,700 with English names).

At build time, Buttery compiles this taxonomy into a local food lexicon:

1. **Aisle mapping:** Around 170 parent nodes in the hierarchy are mapped to grocery store aisles, and specific ingredients inherit their aisle from their nearest mapped ancestor (so `"chicken breast"` automatically lands under **Meat & seafood**).
2. **Ingredient merging:** Canonical food IDs and synonyms let the shopping list recognize that `"1 lb chicken breast"` from one recipe and `"8 oz chicken breast meat"` from another are the same item and combine them.
3. **Dietary & allergen rules:** Parent-child relationships and allergen annotations feed Buttery's rule-based dietary and allergen classifiers.

All of this happens **at build time**. The running Buttery app never makes network requests to Open Food Facts.

## Format of the taxonomy

`ingredients.txt` is a plain-text file of blank-line-separated blocks:

```text
< en: chicken meat
en: chicken breast, chicken breast meat
fr: blanc de poulet, blancs de poulet, poitrine de poulet
de: Hähnchenbrust, Hähnchenbrustfleisch
ciqual_proxy_food_name:en: Chicken, breast, without skin, raw
```

- `< en: chicken meat` declares a parent node in the hierarchy (an entry can have multiple parents).
- `en: chicken breast, chicken breast meat` lists the canonical name first, followed by synonyms. The first language line defines the canonical ID (`en:chicken-breast`).
- Additional language prefixes (`fr:`, `de:`, etc.) provide translations.
- Key-value lines like `ciqual_proxy_food_name:en:` attach metadata such as external database IDs and allergen flags.

## Licensing

Open Food Facts publishes its database under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and its individual contents under the Database Contents License.

Buttery's compiled food lexicon (`packages/food/src/lexicon.json` and `traits.json`) is a **derived database** under the ODbL. It is distributed under the same ODbL 1.0 terms alongside a license notice (`lexicon.LICENSE.md`) recording the exact upstream commit it was built from, and credited on Buttery's [acknowledgements page](https://buttery.recipes/acknowledgements).
