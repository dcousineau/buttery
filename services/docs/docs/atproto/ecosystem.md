---
ail: 4
title: Ecosystem
sidebar_position: 2
description: Other recipe apps on the Atmosphere and how each one relates to the exchange.recipe lexicon.
---

# Ecosystem

Several recipe apps build on the Atmosphere, the open network powered by the AT Protocol. This page tracks apps that store or share recipes as records in your own [Atmosphere account](https://atmosphereaccount.com/). (For inspiration from outside the network, see [`docs/ECOSYSTEM.md`](https://github.com/dcousineau/buttery/blob/main/docs/ECOSYSTEM.md) in the repository.)

## recipe.exchange

[recipe.exchange](https://recipe.exchange/) is a community recipe-sharing site built directly on Atmosphere records. Buttery reads and writes recipes using its `exchange.recipe.*` lexicons. See the [lexicon reference](./lexicons.md) for the full schema.

## pantryhost.app

[Pantry Host](https://pantryhost.app/) is a self-hosted kitchen manager by [@jpdevries.bsky.social](https://bsky.app/profile/jpdevries.bsky.social). Recipes, menus, ingredients, and grocery lists run on your own hardware, and it can import and publish recipes and collections using the `exchange.recipe.recipe` and `exchange.recipe.collection` lexicons.

## arecipe.app

[arecipe](https://arecipe.app/) is a client-only recipe app by [@chase523.bsky.social](https://bsky.app/profile/chase523.bsky.social) that reads and writes recipes directly in Atmosphere accounts.

## kich.io

[kich.io](https://kich.io/) is a pantry and recipe app on the Atmosphere by [@hipstersmoothie.com](https://bsky.app/profile/hipstersmoothie.com). It predates the `exchange.recipe` lexicon and uses its own record format.

## AtChef

[AtChef](https://atchef.eu/) is a recipe-sharing app on the Atmosphere where recipes live under each user's handle (`atchef.eu/profile/<handle>/recipe/<id>`). It uses its own `eu.atchef.recipe` lexicon.

## Flour Blend Calculator

[Flour Blend Calculator](https://bakery.minomobi.com/) is a baking tool for composing custom flour ratios, hydration, and dough settings. It saves blends to your PDS as `exchange.recipe.recipe` records.

## Defluffit!

[Defluffit!](https://defluffit.duplicake.fyi/) by [@duplicake.fyi](https://bsky.app/profile/duplicake.fyi) strips the preamble out of recipe blog posts, keeps the ingredients and steps, and saves the result to your PDS to share on Bluesky.
