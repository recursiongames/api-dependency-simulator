# API Dependency Simulator architecture

## Stack and runtime

The simulator is a buildless static web app. A static HTTP server delivers every asset from `dist/`. Native JavaScript modules handle the application and simulation. The page uses HTML and CSS for layout and controls, Canvas 2D for dependency lines, and browser storage for diagram and theme preferences. Ace 1.43.3 provides the JSON editing surface and is vendored with its worker and license. The browser runs the analysis locally using the diagram as input. Modeled API calls are simulated in memory.

| Path | Responsibility |
| --- | --- |
| `dist/index.html` | Page structure, controls, panels, dialogs, and relative asset references |
| `dist/app.mjs` | Application state, startup, imports and exports, scenario controls, filtering, and rendering |
| `dist/simulation.mjs` | Diagram validation and normalization, scoped models, latency and fault simulation, and traffic projection |
| `dist/editor.mjs` | Editable draft, services and operations forms, layer and journey definitions, presets, Ace setup, and shared validation |
| `dist/theme.js`, `dist/style.css` | Theme preference and media-query handling, theme tokens, layout, badges, and tooltips |
| `dist/diagram.json` | Bundled sample and startup fallback |
| `dist/diagram-json-spec.md` | Model contract and example exposed in the Settings dialog |
| `dist/vendor/ace/` | Vendored editor, JSON mode and worker, dark theme, and upstream license |

## Model and data flow

A layer defines a diagram column. A node occupies one row within a layer. A node owns operations, and each operation declares ordered groups of destination operation IDs. Calls in one group run in parallel. A journey names an entry operation. A scenario preset applies a delay or outage to one or more nodes. The [diagram JSON spec](dist/diagram-json-spec.md) defines the fields.

```mermaid
flowchart TD
    Input["Bundled, imported, or saved JSON"] --> Compile["Validate and normalize"]
    Draft["Diagram editor draft"] --> Compile
    Compile --> Scope["Select a simulation scope"]
    Scope --> Run["Simulate journey call trees"]
    Conditions["Service faults and cache controls"] --> Run
    Run --> Traffic["Project operation and call traffic"]
    Run --> Views["Render map, inspector, and outcomes"]
    Traffic --> Views
```

- `compileDiagram` validates IDs, references, layer positions, rates, and cache policies. It rejects cycles in the operation graph, migrates older cache settings, and returns indexed maps, derived cross-node connections, and serializable source data.
- `setDiagram` owns the active model. Startup first tries the saved browser diagram and falls back to the bundled sample. Imports and the editor use the same compiler. The editor works on a draft and commits it through a callback after validation. Export serializes the active model as JSON.
- `focusOperation` builds a view with one root and the operations, services, and layers reachable from it. `setFilter` chooses either an operation or a journey and builds its warm-cache, time-zero latency baseline. `refresh` reruns the current scenario and updates the renderers together.

## Simulation and traffic

- An operation adds its own `baseMs` and any injected service delay. The slowest call determines a parallel group's elapsed time, and sequential groups add to total time. Calls inherit the remaining parent budget and apply their own timeout, which defaults to 2,000 ms. An outage fails immediately. Required failures can skip later steps, while optional failures can degrade the result.
- A fresh operation-level network cache serves the request before any origin attempt. A stale entry can serve as fallback after a failed origin attempt if the read fits inside the deadline. A caller-local fallback is attached to a call and can serve after a failure. The global Warm/Cold control and elapsed time determine cache availability. Cache age is evaluated at request start. The model uses one representative execution and does not model retries, queues, saturation, or cache refill.
- `simulate` returns journey result trees plus indexes for node and connection states, operation instances, and caches. `projectTraffic` walks the result trees, weighting each journey by `expectedTpm` and multiplying by `callsPerRequest` at each reached call. It sums repeated paths and shared dependencies into operation totals and caller-to-destination totals. A cache hit that bypasses origin contributes zero origin traffic. A failed origin attempt still contributes traffic.
- Operation filtering runs the selected operation for latency analysis, while its traffic still comes from the real modeled journeys. Journey filtering uses only the selected journey's contribution and compares it with the full legacy operation baseline. Missing TPM can produce a partial total. Exact deltas require complete traffic inputs and a legacy baseline. Percent change requires a nonzero legacy baseline.

## Rendering and storage

The map uses HTML buttons for service nodes and Canvas for the lines behind them. Cross-node connection status combines the most severe observed calls sharing that arrow. A separate canvas paints hover highlights above the nodes. The map uses the same tooltip for connection details and the red rising-arrow badge, which lists positive traffic deltas by operation. `ResizeObserver` redraws and realigns the lines when the map changes size.

Diagram saves use the origin-scoped browser key `api-dependency-simulator.diagram.v1`. Theme preference uses `api-dependency-simulator.theme`. The diagram key stores the active model and filename. Applied scenarios, the simulation clock, and active filters live in page memory. Export and import are the portable path for a working diagram. The static host delivers assets and has no API or database component.
