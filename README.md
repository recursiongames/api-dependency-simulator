# API Dependency Simulator

Explore how service outages, latency, and cache behavior affect customer journeys. Compare modeled traffic with legacy transactions per minute (TPM) for each operation. The app runs entirely in the browser with a bundled sample diagram.

## Run locally on Windows

1. Extract the ZIP. Open PowerShell or Command Prompt in the extracted `api-dependency-simulator` folder, where this README lives.
2. With Python 3 available, start a local HTTP server.

   ```powershell
   py -3 -m http.server 8000 --bind 127.0.0.1 --directory dist
   ```

3. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). Press **Ctrl+C** in the terminal to stop the server.

If Python is available as `python`, substitute `python` for `py -3`. On macOS or Linux, use `python3`. An IDE or an existing static server can also serve `dist/` over HTTP. The page uses JavaScript modules and fetches the diagram over HTTP, so serve the directory instead of double-clicking `index.html`. All runtime assets are included. You can run the app without internet access, a package install, or a build command.

## Explore the sample

| Task | Where to start |
| --- | --- |
| Simulate an outage or latency | Select a service in the Dependency map and use the Service Inspector. Use **Clear condition** to remove one service's condition. |
| Test cache behavior | Switch between **Warm** and **Cold**. Use the Cache timeline to advance simulated time. Select a scenario preset to apply its service conditions and restart the clock. |
| Isolate a path | Choose an **Operation** or **Journey**, or select a journey name in **Journey outcomes**. Hover over a connection for operation pairs, projected TPM, and associated journeys. |
| Review traffic changes | Check **Operation traffic**. Switch from **Deltas only** to **All operations** to see rows with missing inputs. Hover over a red **↗** on a node to see which operations are above their legacy baseline. |

In the bundled model, **Read payment history** receives zero origin TPM with a warm cache. Switching to **Cold** projects 1,200 origin TPM against a legacy baseline of 800, a delta of **+400 TPM (+50%)**. The projection estimates offered load. Use a throughput limit or load-test results to assess capacity.

## Edit, save, and transfer a diagram

- **Edit diagram** opens editors for services, operations, layers, journeys, and scenario presets. **Edit service** jumps to the selected service. The **JSON** tab supports syntax highlighting, folding, formatting, and validation.
- **Load JSON** opens a diagram for the current session. **Edit diagram → Save changes** stores the active diagram in this browser at the current origin. A saved copy takes precedence over the bundled diagram on the next visit.
- **Export JSON** downloads the active model. To carry a diagram you previously saved on the hosted site to another computer, export it from the original browser and load the exported file in the local app. This ZIP includes the bundled sample.
- To change the default for every new browser, edit `dist/diagram.json`. Use a fresh browser profile or a different local port to see the new default if a saved copy takes precedence.

The [diagram JSON spec](dist/diagram-json-spec.md) documents fields, constraints, compatibility, and a complete example. The same spec is available in the app under **Settings → JSON spec**.

## Develop and verify

Edit the files under `dist/` directly. The folder contains the source and the complete static site. [ARCHITECTURE.md](ARCHITECTURE.md) explains the modules and simulation rules. [AGENTS.md](AGENTS.md) describes development conventions and change-specific checks.

If Node.js is available, run these syntax checks from the project root. Node.js is optional for running the site.

```text
node --check dist/app.mjs
node --check dist/editor.mjs
node --check dist/simulation.mjs
node --check dist/theme.js
```

Before handing off changes, serve `dist/` and reproduce the Warm/Cold payment-history example above. Also run the workflow you changed. Test diagram edits by saving, reloading, then exporting and loading the exported JSON. Test presentation changes in light and dark mode.

## Host the site

Serve the contents of `dist/` from any static host that serves `.mjs` files with a JavaScript media type. Keep the folder layout intact so the modules, Ace worker, bundled diagram, and JSON spec resolve at relative URLs. The ZIP omits the original hosting manifest and Git metadata so you can put it in a new repository or host it separately.
