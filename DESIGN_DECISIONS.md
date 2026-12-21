# Forest Explorer — multi-patch AOI, multi-scenario, compare report

Design decisions (2026-09-17). Each has a rationale + how to change it.

## Feature 1 — Multiple polygons per AOI ("patches")
- **DD1. AOI = an ordered list of polygon "patches."** Each patch is drawn or uploaded
  separately and is individually deletable. The effective AOI sent to the backend is the
  **union as a GeoJSON `MultiPolygon`**. Rationale: a holding can be several non-contiguous
  forested patches, and it is built up patch by patch. (Alt: a single freehand
  MultiPolygon — rejected: can't delete one patch.)
- **DD2. Plots resolve over the union** — dedup by PLT_CN, acres summed. No double-count
  if two patches hit the same plot (dedup). Backend `aoi_tally` rasterizes the whole
  MultiPolygon in one pass (GDAL handles it), so no per-patch loop.
- **DD3. Adding/removing a patch re-resolves AOI stats and CLEARS existing scenarios,
  announcing it in the status line** ("AOI changed … N prior scenarios cleared (stale)").
  Rationale: scenarios were simulated on the old AOI; keeping them would be misleading.
  Chose a status-line notice over a blocking modal because a patch is already added/removed
  by the time we'd prompt, so a cancel would need a messy rollback mid-draw. (Alt: keep +
  mark stale and re-simulate on the new AOI — more complex; deferred.)
- **DD4. Upload can contribute multiple patches** — every polygon in an uploaded
  GeoJSON/shapefile becomes a patch (MultiPolygon uploads split into parts too).

## Feature 2 — Multiple scenarios per AOI
- **DD5. A "scenario" = { name, plan, result }.** The plan builder edits a *draft* plan;
  "Run scenario" simulates it and stores the result as a new scenario. Multiple scenarios
  coexist for the same AOI. Rationale: one holding is simulated under different scenarios.
- **DD6. One ACTIVE scenario drives the map raster, time slider, left species×DBH stats,
  and projection chart** (i.e. the existing single-sim views show the active scenario). A
  scenario selector (chips) switches the active one. **Re-running while a scenario is active
  OVERWRITES it in place** (tweak-and-rerun); **"+ New" forks a fresh draft cloned from the
  current plan** (keeps its actions so you can change one knob and Run to get a new scenario).
- **DD7. Auto-named `Scenario N`, editable inline**, with a plan-summary subtitle
  (e.g. "grow-only", "thin BA→50 @+10yr, plant DF"). Rationale: quick to run, still labelable.
- **DD8. Backend caches sim images PER TOKEN** (was: last-sim-only). Each scenario run gets a
  fresh token and its own cached raster set; the frontend keeps every scenario's
  `{token,corners,domains,…}`. LRU cap = **12 tokens** to bound memory (older scenarios'
  rasters evict first; their numeric results are still kept client-side). Rationale: lets
  every scenario's raster stay viewable without recompute.
- **DD9. Scenario cap = 8 per AOI** (soft; a Run that would add a 9th is refused with a
  status message telling the user to delete one or overwrite the active one — re-running the
  active scenario is always allowed). 8 = the compare palette length. Rationale: keeps compare
  legible + memory bounded (matches the 12-token image LRU with headroom).

## Feature 3 — Compare report (on demand)
- **DD10. A "Compare" button, enabled only when ≥2 scenarios are simulated.** Opens a
  compare panel; nothing is computed until it is pressed. Rationale: comparing is a step apart from running.
- **DD11. Compare panel = (a) a multi-line projection chart** (one line per scenario) with a
  metric switch (total carbon / live carbon / standing volume / basal area / removed volume),
  **(b) an endpoint table** per scenario (final BA·carbon·volume, cumulative removed volume,
  #plots) with **deltas vs the first scenario as baseline**, and **(c) the final-cycle
  species×DBH comparison is deferred** (kept out of v1 to stay focused).
- **DD12. "Download report" produces a self-contained HTML file** (inline SVG chart + tables +
  AOI summary + each scenario's plan), openable/printable offline. Rationale: the comparison
  has a report of its own. (Alt: PDF — needs a lib; HTML prints to PDF from the browser.)

## Scope / non-goals for this pass
- The PPE cross-stand budget panel stays AOI-wide (not per-scenario) for now.
- Full post-harvest re-projection unchanged.
- Report is comparison-of-simulated-scenarios; not a per-stand ledger.

## Backend changes
- `SIM_IMAGES`: `Dict{token=>Dict{(metric,cycle)=>png}}` + LRU token cap; `/simimage/{token}/…`
  now honors the token.
- `geom_from_geojson` / `_resolve_plots` / `_render_sim_images`: accept `MultiPolygon`
  (verify GDAL path). No new endpoints — compare is client-side over stored results.

## DD13 — PPE as a thinning *mode*, not a separate panel (2026-09-20)

The PPE cross-stand harvest budget used to live in its own panel: it reported which stands a resource-flow
target would cut, but nothing in the projection acted on it. A thin action now carries a `mode`:

* `rule` (default) — the thin fires on **every** stand in its cycle (the original behaviour);
* `ppe` — the budget decides **which** stands are cut in each cycle (target / priority / credit expressions),
  and the thin is applied only to those stands, in those cycles.

Server side, a `ppe` thin makes `_simulate_response` run `simulate_landscape` first, turn its per-cycle
selection into a **per-plot thin schedule**, and project with `simulate_plots(...; plan_for)`. Each plot
therefore carries its own plan (and its own cache key). The per-cycle flow (target, resource, % of target,
stands cut) comes back as `result.ppe` and is shown in the report.

Why a mode rather than a new action kind: PPE answers *where* to cut, not *what* to cut — the thin spec
(metric, residual target, species, DBH window) is unchanged. Keeping one action type means every scenario
comparison, chart and report path works for budget-scheduled thinning with no special-casing.

## DD14 — Report contents (2026-09-20)

The downloadable report now carries: an **AOI snapshot** (the live map canvas — MapLibre is created with
`preserveDrawingBuffer: true` so the WebGL buffer can be read back), the metric-over-time charts, a
**species × diameter** panel (the inventory today plus each scenario's end state, from the projection's
per-cycle `dist`), the endpoint table, the **PPE harvest-budget flow** per scenario, and the plans. The
species chart is generated by `speciesDbhSVG()`, shared with the on-screen chart so the two cannot drift.

## DD15 — Selecting several stands: the box zoom is off (2026-11-16)

**Problem.** Shift-click never added a stand. MapLibre's box-zoom handler (shift + drag) claims every shift + mouse-down and
suppresses the `click` that follows, even without a drag, so the app's click handler was never called.

**Decision.** `map.boxZoom.disable()`; Shift-click, Ctrl-click and ⌘-click all add a stand to the selection (and remove it again).
A click-driven switch to the stands source no longer re-fits the map (before: shift-clicking a stand of a prototype layer zoomed out
to the whole layer, so the next stand had moved).

| Option | Verdict |
|---|---|
| Disable the box zoom, shift-click selects | **chosen**: the documented gesture works; zooming by wheel, buttons and double-click stays |
| Keep the box zoom, select with Ctrl / ⌘ only | rejected: the hints, the docs and habit say Shift |
| Listen to `mouseup` ourselves and bypass the suppression | rejected: a second click path beside MapLibre's |

Ways to select several stands: Shift / Ctrl / ⌘-click from any mode; a plain click with the vegetation source "Delineated stands";
"Select stands in polygon" (every stand whose centroid is inside a drawn polygon). Up to 100 stands.

## DD16 — One chart module; a diameter axis that is a scale (2026-11-16)

`public/charts.js` draws the species × diameter bars and the scenario lines for the app and for the report (replaces
`speciesDbhSVG`, `drawChart`'s own drawing and `compareChartSVG`).
- The diameter classes are an even axis from the smallest to the largest class present (empty classes keep their place); before,
  only the classes with trees were listed side by side, so the axis was not a scale.
- Tick labels are thinned by their measured width so none touches another, and the axis title has its own line (it used to sit
  on the tick baseline, over the first labels).
- Value axes use round steps (1, 2, 2.5, 5 × 10^k).
- Legends are HTML outside the SVG; charts that show the same scenarios or species share one.

## DD17 — The report's map is drawn, not captured; it plays (2026-11-16; supersedes the snapshot of DD14)

**Problem.** The report copied the live WebGL canvas. That picture was whatever the screen showed: cropped by the side panels,
at the wrong zoom, sometimes blank, and when it could not be read the fallback was polygon outlines without imagery.

**Decision.** `public/report.js` draws every frame on a 2D canvas: the basemap tiles of the AOI's extent (fetched with CORS for the
chosen basemap), the projected state (stand polygons coloured by their value, on one colour scale over the scenarios; or the
server's pixel image of the cycle between its corners), the AOI outline, the time and the colour scale. One frame per scenario and
cycle, embedded as JPEG (880 × 520, about 100 kB each). `preserveDrawingBuffer` is no longer needed and is removed.

**Player.** The report carries a small script: Play / Pause, a time slider, speed, one tab per scenario. Under `@media print`
the player is replaced by the first and the last frame of every scenario.

| Option | Verdict |
|---|---|
| Frames + a player in the page | **chosen**: exact frames per cycle, scrubbable, compares scenarios at the same time step, works in every browser, prints as stills |
| A real `<video>` recorded with MediaRecorder (WebM) | rejected: no WebM recording in Safari, real-time recording (seconds per scenario), lossy at 10 to 20 frames, no stills for print without keeping the frames anyway |
| Animated GIF | rejected: 256 colours over imagery, no pause or scrubbing |

If the tiles cannot be read (offline, blocked) the frames are drawn on plain ground and the report says so. If the server no
longer holds a scenario's pixel images (its cache is bounded) the report says for how many cycles.

## DD18 — Report order follows time (2026-11-16)

Sections: the area through time (player) → scenarios (what was simulated) → metrics over time → stand structure through time →
where each scenario ends (table) → harvest scheduling → engines.
- Metrics: fixed order (basal area, standing volume, live carbon, total carbon, removed volume: the stand first, then what was
  taken from it), two to a row, one legend. The compare dialog uses the same order.
- Stand structure: one row per scenario, time from left to right (today, halfway, the end), every panel on the same species
  colours, diameter axis and basal-area scale. Before: "inventory today" and each scenario's end state in one wrapping grid, each
  on its own scale and colours.

**Test.** `test/ui_offline.py`: the real page in headless Chromium with the real map library and no server (files from disk, the
API from `mock_pan.js`, generated tiles): 29 checks of DD15 to DD18.

## DD19 — The same page without a server: data streamed from a static host (2026-12-17)
Goal: Forest Explorer reads its data from Purdue's Data to Science, every layer, with no server of ours in between; later it is a PWA with the engines in the browser.
- **One page, two modes.** `public/data.json` says `{"mode": "server"}` (as before: nothing changes) or `{"mode": "stream", "base": <host>, "bundles": {...}, "sources": [...]}`. Streamed, a service worker (`sw.js`) answers the addresses the server answers (`/countystands`, `/tiles`, `/landtiles`, `/landat`, `/api/aoi`, `/api/fiaplots/*`, `/api/meta`, `/proto`). Chosen over a second version of the page (two to keep in step) and over changing every `fetch` in the page.
- **Bundles**: zips whose members are stored uncompressed, so a piece of a member is a byte range of the zip. Data to Science takes `.tif` and `.zip`, copies a published project's files unchanged to a public bucket, and that bucket answers byte ranges to pages of any origin (checked 2026-12-17). Built by `scripts/stream/` (docs: `docs/STREAMING.md`).
- **The browser computes** the tiles, the summaries of areas and the plots' charts by the server's rules (`public/stream/*.js`). Test: `test/stream_reference.jl` records the server's own answers, `test/stream_engine.js` compares; `test/ui_stream.py` runs the real page.
- **What differs from the server**: TreeMap is cut to Georgia and Florida and its overviews are made again on that cut; where a plot has more trees than the chart shows, another fixed sample is drawn; a zipped shapefile is not read yet (GeoJSON is); no simulation (its panel is hidden).
- **Left out on purpose**: our own estimates of where the plots stand. The plots carry the coordinates FIA publishes.

## DD20 — Areas were read one pixel off (2026-12-17, a fix)
`Raster.aoi_tally` and `aoi_sites` read the raster from column + 1, row + 1 (ArchGDAL's offsets count from 0), against a mask that was in place: every area summary and every simulated area held the pixels 30 m east and 30 m south of the polygon. Found by the comparison of DD19, confirmed with rasterio: on four areas the pixel counts were 0.02 to 0.9 % off and now agree exactly. The map tiles were never affected.

## DD21 — Layers declare themselves; versions in the files' names (2026-12-17)
So that new data do not need a new page. DD19's settings listed every bundle by name; now they say only where the bundles are (a project's id).
- Every zip holds `bundle.json`: id, version, type, title, order, and what it can be coloured by. The file is `<id>_v<version>.zip`; of one id the page takes the newest (`stream/catalogue.js`, from the bucket's own listing). Format in `docs/STREAMING.md` section 2.
- Why inside each zip and not one list for all: Data to Science gives every file another name in the public bucket, so a list could not name the files; and one more file would have to be kept in step with the rest.
- Several stand maps stand side by side (`/countystands/maps.json`, `/countystands/<id>/...`); with a server the one map is as before.
- Needs the page still: a new TYPE of layer.

**DD21, later the same day:** the streamed page opens on the Georgia and Florida stand map cut on the generated vegetation, all counties as tiles, coloured by its basal area, with the data source that map names (`source` in its `bundle.json`). That source is `ae-gafl-2022`: the stands' numbers were read from its measured tables (60 stands each of Baker, FL and Charlton, GA: 1 ft²/ac apart in the median; against the statistics source `aes-gafl-2022` 6 to 7). The raster itself starts off, under the stands. With two stand maps the stands chosen on one become plain patches when the other is shown: the two number their stands alike.

## DD22 — Simulations in the browser (2026-12-17)
The engines are written anew in Rust and compiled to WebAssembly (Pan repository, branch `engine-wasm`, `docs/WASM_ENGINES.md`), HBAD4P+S first. The page asks
for a run as it asks the server; a background thread answers instead (`stream/sim_worker.js`), by the rules of `src/Server.jl`. What the server takes from its
disk (ecoregion, owner, site class, soil, climate, the trees of every stand) comes from two new kinds of bundle, `place` and `trees`. Not here: FVSjl, HBAD 1 to 3.
- Compared with the Julia: 36 whole runs, every number within a relative 1e-12 (accepted: 1e-6), on the `.wasm` itself.
- Random draws have a key that both languages can make, so a run here and a run of the local Explorer differ in their draws, not in their chances, until the
  branch `engine-wasm` is merged into the local engine.
- The default parameter set here is the roster in use (H33, lane mixing 0.2); the local Explorer still starts with the older file of 12-14.
- Without the two kinds of bundle the page says what is missing and shows maps and summaries.

**The same day:** choosing a stand no longer replaces the stands of all counties by its own county (both forms of the page): its whole outline is read from the
county's file beside the map. Stands inside a drawn polygon can be chosen over all counties too, up to six counties under the polygon.

**DD22, the same day: all three engines, and TreeMap.** Biomass Succession and PnET run in the page beside HBAD4P+S, on every data source.
- TreeMap has its own trees file (`trees-treemap2022`): the curated records of its plots for Biomass Succession and PnET, and stand tables of the plots' measured
  trees for HBAD4P+S (standmap G69). The local Explorer runs HBAD4P+S on TreeMap from the same tables.
- 1,663 of the 11,310 plots, mostly of States outside Region 4, have no curated record in the truth database. The trees file takes theirs from the older
  curation; the local Explorer leaves them out of Biomass Succession and PnET runs.
- 63 requests as the page makes them (three places, stands, a thinning, both harvest models; 2,493 plots) were answered by the Julia too. With the same soils every
  number agrees within a relative 1e-12. The page's soils are kept to four decimals: that moves PnET and HBAD4P+S by about 1e-5 (median) on a plot's basal area.
- PnET draws its canopy layers by a plot's place in the request, so one plot more or less moves the others slightly. The Julia does the same.
- A fault of the Julia that the browser does not have: Biomass Succession or PnET on stands that are all without trees ends in an error.
- A check of the page's side of a run (2026-12-17) found the sums, weights, owners and units right, and these faults, mended the same day: a
  county's file that came late could give one stand map's outline under the other's number (tested with the old code: it did); the note on donor plots gave one
  stand's numbers for all; a new engine could meet an old page from the browser's cache; 119 TreeMap plots (1 %) start Biomass Succession and PnET from another
  visit of the same plot, which a warning now says.
- **Kept as it is:** TreeMap's trees are used as measured (1997 to 2022), not grown to the start: TreeMap means a plot to stand for the ground in 2022. HBAD4P+S
  starts all of them in 2025; Biomass Succession and PnET start each plot in its own visit's year, as the local Explorer does. Compare engines by cycle, not by year.
- **Rule for publishing:** a stand map and its trees file go up together, as do TreeMap and its trees file; the page pairs them by name, not by version.
- **An uploaded file** is the area itself (its polygons join as patches), or it only says which stands: those of the stand map chosen whose centre lies inside
  (the rule of "Select stands in polygon"), read county by county. The browser takes 1,000 stands in a run, the local server 100; of more, as many as fit are
  taken, spread evenly over the stands' numbers, so that they stand for the whole area. Osceola National Forest holds 5,771.
- **Runs that stopped half way (2026-12-17; 99 of 100, 588 of 1,000 on the published page).** Not a race: two independent checks reproduced waits without end and
  without a word: a read of the bucket that never answers (its promise kept, so every polygon needing that piece waited on it), and an engine thread that ends
  without an error event. Mended: every read has a time limit (30 s and 1 s a 100 kB, body included) and is tried up to 4 times on a cut line, a busy host or a short
  answer; an engine call not answered in ten times its usual time (at least 30 s) counts as a dead thread, which is made anew; a polygon that fails is tried once
  more, then left out and named in the warnings, and the run stops only when more than a twentieth fail; each run has its own counter and its runners stop with it;
  each polygon's answer is summed into the totals as it comes, in the polygons' order (the results are the same to the byte: checked with both engines), so that a
  thousand stands do not hold a thousand answers. The progress line says what a slow polygon waits for, and when the run itself stops answering.
  Tested: 300 stands with 2 % of reads hanging, cut, stalled or refused and 2 % of engine threads ending silently: all 300 done (before: stuck for good).

## DD23 — A usability pass, versions, a staging page (2026-12-21; docs/USABILITY.md)
Built as docs/USABILITY.md says, in stages A to G, one commit each. Version 0.2.0 (`public/version.json`, the one place; `CHANGELOG.md`).
- **Messages** keep their kinds; one reader (`messages.js`) puts them in plain words, server and streamed engine texts alike. Progress is a ring over the map,
  stand by stand for Pan (the server now counts stands, `/api/simprogress` `units_done`).
- **One plan for every engine** (`plan.js`): FVSjl gets its thins and plants from it; what an engine cannot do is marked on the action, with "change the action"
  or "use another engine". FVSjl does not offer an SDI thin: its THINSDI reads its fields one place off and does nothing (read in FVSjl, not run). Not built:
  translating species codes between engines (B4): FVSjl reads FVS alpha codes only and no table maps them both ways without guesses.
- **The map** has a legend, a background picker, streamside outlines, "no stand here", a find field, and starts where it was left (`feUI`). The left panel goes
  in three steps; the FIA plots are their own group.
- **What the server found** is one table in the log and at `/api/health`, shown in About. `FE_DEV=1` mounts the page with Oxygen's `dynamicfiles`. Not taken:
  a file watcher (a new package for what a reload does).
- **Versions:** MAJOR when a saved plan, report or bundle of before is no longer read, MINOR for something new, PATCH for a fix. Plans carry `format: 2` and
  `explorer_version`; a page and server of different versions say so. The streamed service worker keeps no page file in place of the site's: it asks the site
  every time (`cache: 'no-cache'`) and uses its copy only when the site cannot be reached.
- **Staging** is a whole page in `dev/` of `gh-pages` (a folder, because a service worker answers only below its own), `dev.html` sends there. Names the browser
  keeps for the site carry the page's folder, so the two pages do not share settings or caches; at the site's top (the server) they are as before. Not taken: a
  second branch or repository (a second Pages site to set up), or `?dev=1` on one page (one worker would answer both).
