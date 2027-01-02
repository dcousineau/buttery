A pill label — Buttery's eyebrow above page titles, plus role/status chips and recipe metadata tags.

```jsx
<Badge variant="secondary">A social recipe box on the open web</Badge>
<Badge variant="outline">vegetarian</Badge>
<Badge>owner</Badge>
```

- `secondary` (butter) is the canonical eyebrow, always with `margin-bottom` above an `.display-title` heading.
- `outline` is the metadata/facet tag (cuisine, diet, yield) and the "you" marker.
- Uppercase micro-chips ("soon", "priority") use `variant="outline"` at `0.6rem` with letter-spacing.

Recipe state — draft, household only, public — is always one of these three pills, at `size="xs"`:

```jsx
<Badge variant="secondary" size="xs"><Icon name="cloud-off" /> Draft — only in Buttery</Badge>
<Badge variant="secondary" size="xs"><Icon name="house" /> Household only</Badge>
<Badge variant="outline" size="xs"><Icon name="globe" /> Public</Badge>
```

- Markers follow the state as their own `outline` pills: `pencil` "Edited for your household", `cloud-upload` "Not yet saved to household".
- Where the state is also the way out of it, the pill is a button with the short label: "Draft · Save to household", "Household only · Make public".
- In a list row, draw the glyph alone at 12px with the label as its accessible name.
