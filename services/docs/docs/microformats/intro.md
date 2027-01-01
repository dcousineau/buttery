---
ail: 4
title: The semantic web, briefly
sidebar_position: 1
description: How schema.org and microformats.org approach structured data on the web, and the three syntaxes schema.org uses.
---

# The semantic web, briefly

To a person, a recipe page is obvious: a title, an ingredient list, numbered steps, and a cook time. To a parser, it is a tree of `<div>`s. Without explicit markup, software has to guess which list is the ingredients and which number is the oven temperature.

The **semantic web** is the long-running effort to make web pages describe their own meaning to machines. Two distinct traditions grew out of that effort: [schema.org](https://schema.org) and [microformats.org](https://microformats.org). Buttery reads both when importing recipes from a URL.

## About this page

|                |                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| **Covers**     | History, design trade-offs, and the three syntaxes for schema.org                                               |
| **Next pages** | Property-by-property references for [`schema.org/Recipe`](./schema-org-recipe.md) and [`hRecipe`](./hrecipe.md) |

---

## The W3C semantic web stack {#problem}

Tim Berners-Lee, James Hendler, and Ora Lassila laid out the original vision in their May 2001 _Scientific American_ article, [_The Semantic Web_](https://www.scientificamerican.com/article/the-semantic-web/): an extension of the web where structured data lets software agents answer cross-site queries and act on your behalf.

To support that, the W3C built a formal stack of standards:

| Layer                                                  | Purpose                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| **[RDF](https://www.w3.org/RDF/)**                     | Universal data model where every fact is a subject-predicate-object triple. |
| **[RDF Schema](https://www.w3.org/TR/rdf-schema/)**    | Type hierarchies (e.g., declaring that a `Recipe` is a `CreativeWork`).     |
| **[OWL](https://www.w3.org/OWL/)**                     | Formal ontology language for logic and inference.                           |
| **[SPARQL](https://www.w3.org/TR/sparql11-overview/)** | Query language for RDF graphs.                                              |
| **[RDFa](https://www.w3.org/TR/rdfa-core/)**           | Attributes for embedding RDF triples inside HTML.                           |

While powerful, the full W3C stack proved too complex for everyday web publishing. By 2006, Berners-Lee, Nigel Shadbolt, and Wendy Hall noted in [_The Semantic Web Revisited_](https://eprints.soton.ac.uk/262614/) that widespread adoption remained unrealized. Ontologies are hard to agree on, and as Cory Doctorow argued in his 2001 essay [_Metacrap_](https://people.well.com/user/doctorow/metacrap.htm), invisible metadata tends to rot or be spammed when regular authors have no reason to maintain it.

---

## Pave the cowpaths: microformats {#microformats}

Microformats started from the opposite direction: instead of inventing a new knowledge representation language, standardize the HTML patterns web authors were already writing.

The W3C's 2007 [_HTML Design Principles_](https://www.w3.org/TR/2007/WD-html-design-principles-20071126/#pave-the-cowpaths) summarized this approach:

> **Pave the Cowpaths.** When a practice is already widespread among authors, consider adopting it rather than forbidding it or inventing something new.

Microformats built on three rules: design for humans first and machines second, keep structured data visible on the page, and reuse existing standards. Rather than introducing new tags or sidecar files, microformats use ordinary HTML `class` attributes on the markup already being rendered.

### Early history

In December 2003, Tantek Çelik, Eric Meyer, and Matthew Mullenweg introduced **XFN** (XHTML Friends Network), which used `rel` attributes on links to describe relationships between people. In September 2004 at FOO Camp, **hCard** and **hCalendar** mapped the IETF's vCard (RFC 2426) and iCalendar (RFC 2445) specs 1:1 into HTML class names. **microformats.org** launched on 20 June 2005 as the community hub with Tantek Çelik, Rohit Khare, and CommerceNet Labs.

### microformats1 and microformats2

The original specs — now called **microformats1** (mf1) — each defined their own unprefixed class names (`fn`, `summary`, `ingredient`). That meant every vocabulary needed custom parser rules, and generic class names often collided with site CSS.

**microformats2** (mf2), introduced in May 2010, solved both problems by adding short prefixes to every class name:

| Prefix | Meaning                                                  | Example          |
| ------ | -------------------------------------------------------- | ---------------- |
| `h-*`  | Root object type                                         | `h-recipe`       |
| `p-*`  | Plain-text property                                      | `p-name`         |
| `u-*`  | URL property                                             | `u-photo`        |
| `dt-*` | Date, time, or duration property                         | `dt-duration`    |
| `e-*`  | Embedded HTML property (preserves inner markup and text) | `e-instructions` |

Because the prefixes tell the parser how to extract each value, a single mf2 parser can turn any mf2 vocabulary into JSON without knowing the vocabulary in advance:

| microformats1 | microformats2 | Domain                   |
| ------------- | ------------- | ------------------------ |
| hCard         | `h-card`      | People and organizations |
| hCalendar     | `h-event`     | Events                   |
| hAtom         | `h-entry`     | Blog posts and articles  |
| hReview       | `h-review`    | Reviews                  |
| hRecipe       | `h-recipe`    | [Recipes](./hrecipe.md)  |

---

## Search engines and schema.org {#schema-org}

Alongside microformats, HTML5 introduced **Microdata** (`itemscope`, `itemtype`, `itemprop`, `itemid`, `itemref`), an attribute syntax for attaching URL-based vocabularies to DOM elements.

On **2 June 2011**, Bing, Google, and Yahoo! launched [schema.org](https://schema.org) (joined by Yandex in November 2011) to provide a single shared vocabulary for those attributes.

Schema.org succeeded across the commercial web because search engines tied it directly to rich search results — recipe cards, star ratings, and cook times right in the search page. Publishers had a clear incentive to add the markup, and by 2024 schema.org appeared on over 45 million domains. The vocabulary is maintained by a steering group and the W3C Schema.org Community Group, and now covers more than 800 types (version 30.0 shipped in March 2026).

---

## Three syntaxes, one vocabulary {#syntaxes}

Schema.org is a **vocabulary**, not a file format. It defines types like `Recipe` and properties like `cookTime`, which can be written in three supported syntaxes:

| Syntax        | Where it lives  | Standard                                  | How it works                      |
| ------------- | --------------- | ----------------------------------------- | --------------------------------- |
| **Microdata** | HTML attributes | WHATWG HTML Living Standard               | Annotates visible HTML elements   |
| **RDFa Lite** | HTML attributes | W3C Recommendation (June 2012)            | Annotates visible HTML elements   |
| **JSON-LD**   | `<script>` tag  | W3C Recommendation (1.0 in 2014, 1.1 now) | Standalone JSON block in the page |

**Microdata** attaches properties directly to HTML elements:

```html
<div itemscope itemtype="https://schema.org/Recipe">
  <h1 itemprop="name">Sourdough</h1>
</div>
```

**RDFa Lite 1.1** uses five attributes (`vocab`, `typeof`, `property`, `resource`, `prefix`) to express RDF triples in HTML:

```html
<div vocab="https://schema.org/" typeof="Recipe">
  <h1 property="name">Sourdough</h1>
</div>
```

**JSON-LD** places a standalone JSON object inside a `<script type="application/ld+json">` block:

```json
{ "@context": "https://schema.org", "@type": "Recipe", "name": "Sourdough" }
```

### Why JSON-LD dominates

Inline syntaxes like Microdata and RDFa guarantee that the machine-readable data matches what the reader sees, because both come from the same DOM nodes. However, they are fragile when templates change: moving a cook time into a sidebar or refactoring a component can silently break the item hierarchy.

JSON-LD decouples structured data from the DOM. A CMS or backend can serialize a single JSON block into `<head>` regardless of how the frontend styles the page, and Google has recommended JSON-LD since 2017. The trade-off is that the JSON-LD block and the visible page can drift out of sync without anyone noticing.

---

## How the two ecosystems compare today {#today}

|                     | schema.org                                         | microformats2                                      |
| ------------------- | -------------------------------------------------- | -------------------------------------------------- |
| **Scale**           | 800+ types, versioned releases                     | ~20 community vocabularies                         |
| **Governed by**     | Search-engine steering group + W3C community group | Open community wiki                                |
| **Syntaxes**        | JSON-LD, Microdata, RDFa                           | HTML `class` attributes                            |
| **Primary readers** | Search engines, recipe importers, crawlers         | IndieWeb tools, feed readers, Webmention endpoints |
| **Design focus**    | Broad domain coverage and easy CMS injection       | Human-authored HTML and zero duplication           |

Schema.org is built for search indexing and broad machine extraction, usually emitted as a JSON-LD block alongside the page. Microformats2 powers the [IndieWeb](https://indieweb.org) ecosystem (including W3C's [Webmention](https://www.w3.org/TR/webmention/) protocol) and favors keeping markup in the visible HTML so it never drifts from what the reader sees.

Buttery's recipe scraper parses both. The next two pages cover how each vocabulary represents a recipe:

- **[schema.org/Recipe](./schema-org-recipe.md)** — the hierarchy, properties, and real-world quirks of the search-engine standard.
- **[hRecipe](./hrecipe.md)** — the `hrecipe` and `h-recipe` class vocabularies.

---

## Further reading

| Source                                                                  | Description                                 |
| ----------------------------------------------------------------------- | ------------------------------------------- |
| [schema.org](https://schema.org)                                        | Official vocabulary browser                 |
| [microformats.org](https://microformats.org)                            | Community wiki, specifications, and parsers |
| [Semantic Web](https://en.wikipedia.org/wiki/Semantic_Web)              | Overview of the W3C semantic web stack      |
| [Microformats](https://en.wikipedia.org/wiki/Microformat)               | History and format list                     |
| [Schema.org](https://en.wikipedia.org/wiki/Schema.org)                  | Launch, sponsors, and governance            |
| [Microdata (HTML)](https://en.wikipedia.org/wiki/Microdata_%28HTML%29)  | HTML attribute syntax and spec history      |
| [RDFa](https://en.wikipedia.org/wiki/RDFa)                              | RDFa 1.0, 1.1, and RDFa Lite                |
| [JSON-LD](https://en.wikipedia.org/wiki/JSON-LD)                        | Linked Data in JSON                         |
| [Webmention](https://en.wikipedia.org/wiki/Webmention)                  | W3C cross-site notification protocol        |
| [HTML Design Principles](https://www.w3.org/TR/html-design-principles/) | W3C note introducing "pave the cowpaths"    |
