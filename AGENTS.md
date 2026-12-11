# API Dependency Simulator development guide

These instructions apply to the whole project. Start with [README.md](README.md) for local startup, [ARCHITECTURE.md](ARCHITECTURE.md) for the code map, and the [diagram JSON spec](dist/diagram-json-spec.md) for the data contract.

## Find the right place to change

| Change | Start here |
| --- | --- |
| Diagram fields, timeouts, cache behavior, or traffic projection | `dist/simulation.mjs` |
| Scenario controls, filters, map, inspector, timeline, tooltips, or tables | `dist/app.mjs`, then `dist/index.html` and `dist/style.css` as needed |
| Editor controls, draft state, or JSON tab behavior | `dist/editor.mjs` |
| Theme preference or design tokens | `dist/theme.js` and `dist/style.css` |
| Default example or authoring guidance | `dist/diagram.json` and `dist/diagram-json-spec.md` |

## Development conventions

- Edit `dist/` directly. Keep it runnable as a static site with relative asset URLs. Keep browser dependencies local and preserve the Ace distribution and its license when changing it.
- Keep model validation, simulation, and traffic projection independent of the DOM. Reuse `compileDiagram` for imports and editor saves so both entry points accept the same format.
- Treat IDs as stable references. Keep older accepted diagram shapes working when changing the schema. Update the form editor, JSON spec, and example when a field or its semantics change.
- Preserve missing-versus-zero semantics for TPM. Update the shared traffic comparison or projection code when changing the math so the table, inspector, map indicators, and tooltips remain consistent.
- Render imported labels and descriptions as text. Keep bundled examples generic. Use local diagrams for environment-specific names, traffic inputs, and other internal details.
- Reuse CSS theme tokens and native controls where possible. Preserve keyboard operation, focus visibility, and text equivalents for state communicated by color or icons.

## Check changes through the normal workflow

1. Run `node --check` on edited JavaScript files if Node.js is available. Serve `dist/` over HTTP using the README instructions.
2. For model or simulator changes, exercise the edited behavior with the bundled sample or a focused JSON fixture. Include the relevant deadline, outage, cache, or scope boundary. Verify the sample's warm-to-cold traffic delta and a request skipped after a required call fails if you touch traffic calculation.
3. For editor or schema changes, try an invalid diagram and a valid older diagram. Exercise the form editor and JSON tab, then save, reload, export, and re-import. Verify that unrelated settings survive the round trip.
4. For UI changes, test the affected controls in light and dark mode and at a narrow viewport. For map changes, check tooltips and canvas alignment after filtering, resizing, and scrolling.

In the handoff, identify the files changed, the user workflow verified, and any model assumptions or checks still outstanding.
