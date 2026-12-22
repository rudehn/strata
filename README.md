# Strata

A self-hosted tool for architecture models: a property graph you can draw, drill into and query, with AI agent access planned after the core editor.

**Status:** version 1 is being built.
Models can be listed, created, renamed, duplicated and deleted.
Each one opens on a canvas, where nodes are added, named, connected, moved and deleted, with autosave and undo.
A panel edits names, types, descriptions and properties.
The browser tests need Chromium and WebKit: `npx playwright install chromium webkit`.
`npm run perf` measures speed, as [performance](docs/performance.md) describes.
See the [design](docs/superpowers/specs/2026-12-21-strata-design.md).
