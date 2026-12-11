# API Dependency Simulator — diagram JSON spec

## Instructions for the agent

Read the attached architecture diagram, its legend, and any accompanying notes. Produce one UTF-8 JSON file named `diagram.json` for the API Dependency Simulator. If you cannot create a file, return the complete JSON in one code block.

1. Map columns or tiers to layers and boxes to nodes. Give each layer, node, and operation a stable, nonempty ID. Use lowercase kebab-case IDs, such as `accounts-api`.
2. Identify the operations shown or implied by the calls. When only services and arrows are shown, create a clearly named representative operation on each service with enough detail to preserve the call paths. Use distinct operations when the diagram shows different behavior, such as a cacheable read and a live eligibility check.
3. Model each request arrow as a call from the caller operation to the destination operation. Read the arrow legend first and omit response arrows and non-request relationships. Keep separate flows separate. Ask about ambiguous edges or document your interpretation.
4. Use documented timings, cache settings, and traffic rates when available. Leave unknown traffic rates absent. Where timings are unknown, use illustrative `baseMs` values and the default call timeout. Mark assumptions in a short handoff note outside the JSON. Omit cache policies and optional-call flags unless the diagram or notes support them. Do not invent a production SLO.
5. Select journey entry operations for the customer-facing or system flows the diagram illustrates. Add useful fault presets for review. Validate the JSON, confirm every ID reference resolves, and check the operation graph for cycles. Use **Load JSON** in the simulator to verify it when available.

## Fields and constraints

| Field | Required | Format |
| --- | --- | --- |
| `title` | Yes | Nonempty display name. |
| `layers` | Yes | Nonempty array of `{ "id": "...", "label": "..." }`. Order is left to right. |
| `nodes` | Yes | Nonempty array of `{ "id": "...", "label": "...", "layer": "<layer ID>", "row": 1 }`. Row is a positive integer ordered top to bottom. A layer and row pair must be unique. Optional `detail` is a short description string. |
| `operations` | Yes | Nonempty array of `{ "id": "...", "label": "...", "node": "<node ID>", "baseMs": 20 }`. `baseMs` is a nonnegative number for work inside the service, excluding downstream calls. Optional `legacyTpm` is the operation’s existing transactions per minute. |
| `operations[].steps` | No | Array of call groups, for example `[[{"to":"lookup"}],[{"to":"write"},{"to":"audit","optional":true}]]`. Groups run in order. Calls within a group run in parallel. Omit steps for a leaf operation. |
| `journeys` | Yes | At least one entry in display order. Use an operation ID string or `{"operation":"<operation ID>","expectedTpm":1200}`. Do not repeat operation IDs. The UI uses each entry operation's label as the journey name. |
| `presets` | No | Array of `{ "label": "...", "nodes": ["<node ID>", "..."], "mode": "down" }`. Use a nonempty list of unique node IDs. For latency, use `"mode": "delay"` and integer `"ms"` from 1 through 10000. One preset applies the same condition to every listed service. |

A call requires `to`, the destination **operation ID**. Optional `timeoutMs` is a positive number in milliseconds and defaults to 2000. Optional `callsPerRequest` defaults to 1 and sets the average downstream calls per reaching request for the traffic projection. It can be fractional. Optional `optional: true` means the calling operation can degrade if that call fails. Optional `fallbackCache` is the calling operation’s local fallback for this particular call. It is used if the call fails or times out and enough time remains on the caller's deadline.

Optional `cache` on an operation models a network cache shared by all callers. A warm, fresh entry serves the response before contacting the service, including while the service is down. When the entry is stale, the simulator attempts the live operation, then serves stale network data on failure if the cache read still fits within the deadline. Leave both cache fields absent for a live-only call to an uncached operation.

Both cache policies are objects with `freshForSeconds`, `serveStaleForSeconds`, and `readMs`. Optional `initialAgeSeconds` defaults to zero. Durations and initial age must be nonnegative safe integers in seconds, and their freshness-plus-stale duration must also fit within a safe integer. `readMs` is a nonnegative number. Entries expire after the stale grace period. Cold mode simulates missing entries for both cache types. A down caller cannot serve its local fallback.

All TPM inputs and call multipliers must be finite and nonnegative. Missing TPM is unknown, and zero is an explicit rate. The projection counts origin attempts and uses the current cache and outage settings.

Arrows are derived from cross-node calls. Calls within the same service are allowed and do not draw an arrow. All calls must form a directed acyclic graph at the operation level. Use distinct stages when a service is revisited within a flow. Use standard JSON with double quotes and no comments or trailing commas.

## Complete example

```json
{
  "title": "Account overview",
  "layers": [
    {"id": "client", "label": "Client"},
    {"id": "digital", "label": "Digital APIs"},
    {"id": "domain", "label": "Domain APIs"}
  ],
  "nodes": [
    {"id": "web", "label": "Web app", "layer": "client", "row": 1},
    {
      "id": "digital-accounts",
      "label": "Digital Accounts",
      "layer": "digital",
      "row": 1
    },
    {"id": "accounts-domain", "label": "Accounts Domain", "layer": "domain", "row": 1},
    {"id": "rewards-domain", "label": "Rewards Domain", "layer": "domain", "row": 2}
  ],
  "operations": [
    {
      "id": "view-overview", "label": "View account overview", "node": "web", "baseMs": 20,
      "steps": [[{"to": "load-overview"}]]
    },
    {
      "id": "load-overview", "label": "Load overview", "node": "digital-accounts", "baseMs": 25,
      "steps": [[{"to": "read-account", "fallbackCache": {"freshForSeconds": 300, "serveStaleForSeconds": 600, "readMs": 5}}, {"to": "read-rewards", "optional": true}]]
    },
    {"id": "read-account", "label": "Read account", "node": "accounts-domain", "baseMs": 65, "legacyTpm": 800},
    {"id": "read-rewards", "label": "Read rewards", "node": "rewards-domain", "baseMs": 80, "cache": {"freshForSeconds": 120, "serveStaleForSeconds": 180, "readMs": 9}}
  ],
  "journeys": [{"operation": "view-overview", "expectedTpm": 1200}],
  "presets": [
    {"label": "Domain outage", "nodes": ["accounts-domain", "rewards-domain"], "mode": "down"},
    {"label": "Slow domains", "nodes": ["accounts-domain", "rewards-domain"], "mode": "delay", "ms": 500}
  ]
}
```
