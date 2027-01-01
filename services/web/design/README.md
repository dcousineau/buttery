# Buttery gallery

From the repository root, run `pnpm --filter @buttery/web design:gallery`
and open [the gallery](http://127.0.0.1:4173/design/index.html).
This builds a standalone static preview from the web components, stylesheet
and local fonts. It does not start the app or access household data.
Rebuild after edits. Stop the preview before running the browser suite.

Run `pnpm --filter @buttery/web design:test` with Google Chrome installed.
Playwright starts its own loopback preview and stops it afterwards.
The suite checks the split view at its boundaries, keyboard focus, dialog
resizing, cooking, touch targets, and planning controls in both themes.
Screenshot references were captured in Chrome on macOS. Font rasterization
can vary on other systems. Inspect differences under `services/web/dist/design-results`
before intentionally refreshing with `pnpm --filter @buttery/web design:test --update-snapshots`.
Review the four images in `design/snapshots` before committing.

Production layout and component usage are described in [the brand guide](../../../docs/BRAND.md#layout).
