# Usability pass (2026-12-21): what to build

Scope, in order of weight: (a) the scenario builder as engine-agnostic as it can be (one "cut" action, not "+ Thin / harvest" beside
"+ Harvest"); (b) the warnings of a run, hard to understand now, in plain words; (c) a card that says something about the stands (stand age) in place of
the "number of plots", which does not; (d) the progress of a run, now out of sight below the plan, at the top, as a ring; (e) the thirteen points below.
**Engine names stay as they are** (FVSjl, Biomass Succession, PnET, HBAD…).

## Rules that hold for all of it

- The page has two forms: served by the Julia server, and STREAMED from a static host (docs/STREAMING.md; `public/stream/*`, `public/sw.js`). Both must keep
  working. A new server answer (e.g. `/api/health`) must be optional for the page: absent, the page says nothing or falls back.
- The Pan repository (`$WORKSPACE/landis_fe`) and `fe_pan` are NOT touched. The texts the server and the Pan worker send are matched by prefix in
  `src/Server.jl` (`_GENERATED`, `"Pan volumes"`, `donor_re`), by `PanUI.recoverFromError` and by the tests: they stay as they are. Plain wording is made ON
  THE PAGE, by one reader (below).
- No request to a service outside this machine is added (no geocoder). Headless tests answer every outside address (background tiles) with a grey picture, as
  `test/ui_stream.py` does: no place of ours leaves the machine.
- Nothing silently changes what the user asked: an action the chosen engine cannot run blocks the run with a plain sentence and a way out.
- Wording on the page: short, plain, no codes (no "AOI", "PPE", "cyc", "tpa", "L4", "AGB", "donor", "cohort", "STDORGCD" in what is read; a code may sit
  in a tooltip). Units are said. The existing text of a control's tooltip is kept unless it is wrong.
- Remembered choices go to `localStorage` under one key (`feUI`), read with a try/catch; a stored value that no longer exists is ignored.
- Ids that other code or the tests read (`#basemap`, `#source`, `#stArea`, `#stColor`, `#runSim`, `#simWarn`, `#cards`, `#engine`, `#actions`…) are kept, or
  every reader is changed with them: grep before renaming.

## A · Messages of a run, progress, summary cards, the run line

**A1 Messages.** New `public/messages.js` (no DOM, usable from node): `Messages.read(text) -> { kind, text, original }`, kind one of
`problem` (something asked was not done, or part of the area was left out), `data` (what stood in for missing data, and how much), `method` (how the run was
made: start vegetation, experimental models, engine limits). A table of patterns covers EVERY text of `src/Server.jl`, `src/PanEngine.jl` and of the Pan
worker (`landis_fe/src/scenario*.jl`, `src/config/params_yaml.jl`: read them there, change nothing), numbers carried into the plain sentence. A text no pattern
knows is shown as it came, kind `problem`. Each plain text: what happened, what it means for the result, what to do if anything can be done.
`#simWarn` becomes "About this run": problems first under "Not done as asked" (shown), then "Data filled in" and "How this run was made" (closed
`<details>`, with counts). The per-stand details stay in their own closed list. The status line counts problems only. The parameter set's warnings
(`renderParamsInfo`), `panMsg`, the report (`report.js`, if it prints warnings) use the same reader. `Messages.error(text)` does the same for the `error`
texts the server returns and for the page's own status texts ("AOI error", "simulate error", "JS error", "UI init error"…): a plain sentence, the original in
the element's `title`.

**A2 Progress.** A pill fixed at the top centre of the map (above everything, never scrolled away): an SVG ring with the percentage inside, one line of text
(what is done of what, e.g. "7 of 24 stands", and what a slow one waits for), the seconds elapsed. Before the first count it turns without a number. The Run
button shows "Running… 42 %"; the tab title carries the percentage while a run lasts. At the end it says "done" for two seconds and goes; on an error it stays
with the plain error and a ×. The bar under the plan goes. The words say "stands" / "areas", never "plots" (see A3).

**A3 Summary cards.** "Plots" / "Micro-stands" leave the cards, the status line and the compare table. In their place: **Stand age** — the area-weighted mean
age of the chosen stands that carry one (`AE_AGE` in the stands layers; look for what the TreeMap cut's layers and `/api/aoi` can give for a drawn patch),
with the least and the most below it; when no age is known for any chosen polygon the card says **Stands** ("3 stands + 1 patch"). The projected cards
("Plots simulated") show the area simulated instead. The status line after an area is chosen: acres of forest, in how many stands / patches.

**A4 The run line.** Beside Run, always in view when the plan is open, one line that says what a run will do, kept up to date: how many stands and patches
(and how many are riparian and will not be cut), the acres, the engine, the periods and years ("10 periods of 5 years, to 2076"), the number of actions; and,
in its place, the reason a run cannot start (A-blocking sentence of B3).

## B · One plan for every engine

**B1 One cutting action.** The plan's actions are: **Cut** (kind `harvest`, the schema Pan already reads: when, repeat, which trees by species / diameter /
age, what is left or taken — clearcut, leave basal area, leave trees per acre, leave stand density index, take a share of the biomass — from below / above /
in proportion, which stands, plant after), **Plant**, **Harvest as usual** (`bau_harvest` / `rx_harvest`, unchanged). The kind `thin` is no longer made by the
page: a plan or scenario that holds one (a saved file, a bundle) is read into a `harvest` action (metric/target → what is left, target 0 → clearcut;
`mode: 'ppe'` → the stands are chosen by the budget, its three expressions kept under `stands.budget`). One button, "+ Add action", offers: Thinning (leave
80 ft²/ac basal area, from below), Clearcut and plant, Partial cut (take 30 % of the biomass), Plant, Harvest as usual. The first three make the same action
with other starting values; a row's tag is "Clearcut" or "Cut" by its values. `#addThin`, `#addHarvest`, `#addBau`, `#addPlant` go (or stay hidden for the
tests that click them, each making the action above).

**B2 What an engine can run** is ONE table in new `public/plan.js` (no DOM, node-testable), by engine id with a rule for `pan-*`: which ways of leaving /
taking, which directions, which tree filters, which stand choices, repeats, planting after, cutting at "now", Harvest as usual. Read `src/FiaSim.jl`
(`thins`, `plants`), `src/Server.jl` (`_parse_plan`, `_strip_harvest`, the PPE budget) and `landis_fe/src/scenario.jl` before filling it: it must say what
the code does. `Plan.forEngine(plan, engineId) -> { plan, problems }` gives the request's plan: for the Pan engines the plan as it is (budget choice: a
problem); for FVSjl each Cut becomes `thin` action(s) (a repeat becomes one per period it falls on, plant-after a `plant` action, the budget choice
`mode: 'ppe'`), and what FVSjl cannot express is a problem in plain words ("FVSjl cannot take a share of the biomass: say what is left (basal area, trees
per acre or density), or choose another engine"). `Plan.fromAny(plan)` reads old plans (B1). `Plan.summary(action, plan)` is the one text of an action
(chips, compare table, report).

**B3 The builder.** The same rows whatever the engine. A field the chosen engine cannot honour is marked (a small "not with FVSjl" beside it, the reason in its
tooltip) but stays editable: the plan is the user's, the engine is a choice. With problems the run is blocked and the run line (A4) says the first one and
offers what applies: "change the action" (focus goes to the field) or "use HBAD4P" (an engine without that problem). The separate "Landscape harvest budget
PPE" panel becomes a stand choice of the Cut row ("stands chosen by a harvest budget across stands", FVSjl only); its own run button and table stay
reachable from that row. Saved plans are engine-neutral; a scenario keeps the plan as built and the engine it ran with.

**B4 Species (do last; drop it if it cannot be made sure by reading code).** A species typed must mean the same tree to every engine. Read how FVSjl decodes
a species in a keyword (alpha code, FIA number, PLANTS symbol?) and what the Pan parameter sets name. If both take PLANTS symbols, the plan holds those, the
list offers "PITA — loblolly pine", and the default planted species is loblolly pine, not "DF". If not, species stay as they are, and DD23 says so.

## C · The map

1. **Stands status line**, always shown when the stands group is open and repeated in the map legend: which stand map (its title or folder), the county, how
   many stands, how many riparian; or, plainly, that this server has no stand map and what to set (`FE_COUNTY_STANDS`).
2. **Background picker on the map** (a control at the map's edge); `#basemap` stays the one element behind it.
3. **Legend on the map**, one box, always there, of what is coloured now: the source's attribute (ramp, units), the stands' colouring (classes or ramp), a
   run's result (ramp), the land explanations when that layer is on. **Riparian stands** carry a teal dashed outline under every colouring, with its legend
   entry, in the county layer and, where the tiles carry `riparian`, in the tiled layer.
4. **A click that hits no stand** (stands layer on) answers "why is there no stand here": the land at that point in plain words (the explanation the map
   tools already ask for at the map centre: reuse that request). A click on a stand is as now.
5. **Start where there is data.** With a county stand map on the server the page starts with the stands layer on, at the county last seen (else the first),
   with the last colouring, background, data source and map view. The streamed page's own start (stands.js `standMaps`) must not change for a first visit.
6. **Find a county or a point.** A search field over `#stArea`: typing narrows the counties ("ogle" → Oglethorpe, GA), Enter takes the first; "33.9, -83.1"
   (latitude, longitude) moves the map there. Local only.

## D · The panels

7. **What the map shows is one thing, what a simulation starts from another.** The left panel says so: "Vegetation data" (the source: "the summary and the
   simulations start from this"; the stands' vegetation) and "Map display" (show the source's layer, land layers, opacity, background). The mechanics (one
   source) do not change.
8. **Three steps**, always at the top of the left panel, the current one marked: 1 choose stands or draw an area, 2 build a plan, 3 run and compare; with the
   one sentence of what to do now. The empty plan panel says the same.
9. **FIA plot trajectories leave the main list**: their own closed group "Explore FIA plots" near the end; the layers group holds the stands.
10. **Plain names** for controls and options (see the wording rule); engine names untouched.

## E · The server (Julia: parse-checked only, never run here)

11. (4 above needs nothing new if the request exists.)
12. **What the server found**: at the start one table in the log of every data folder and file it looks for (found / missing, the path, what is off without
    it), and the same as JSON at `/api/health`; the page's "About" shows it, and names what is missing in plain words.
13. **`FE_DEV=1`**: the page's files are read anew at every request (Oxygen `dynamicfiles`, its signature as in the depot's source), so a
    change of the page needs no restart. Off by default; `serve_pan.sh` and the README say it.

## F · Versions (2026-12-21)

- **One number for the Explorer**, `MAJOR.MINOR.PATCH`, in ONE place: `public/version.json` (`{"version": "0.2.0", "date": "2026-12-21"}`), which both forms
  of the page read. `Project.toml` carries the same number; a test fails when the two differ. This pass is **0.2.0** (0.1.0 = everything before it).
  MAJOR: a saved plan, a report or a bundle of the version before is no longer read. MINOR: something new. PATCH: a fix.
- **Where it shows:** under the page's title and in "About"; the server's first log line and `/api/meta` (`version`), `/api/health`; a saved plan
  (`explorer_version`, and `format: 2` for the plan with one cutting action: a file without `format` is the old form and is read by `Plan.fromAny`); the
  report's foot. In the streamed form the service worker must not keep serving an older page once `version.json` is newer: say how it is made sure.
- **Page and server out of step:** when `/api/meta` names another version than the page's own `version.json` (a page kept by the browser), one line says
  "this page is older than the server: reload" (never a silent mismatch).
- **`CHANGELOG.md`** beside the README, newest first, one short plain line per change the user can see; 0.2.0 = this pass, 0.1.0 = one line.
- **A tag** `forest-explorer-v0.2.0` on the last commit of this pass (local; nothing is pushed). The engines' own versions are not this number: "About" names
  the engine build where the server knows it (the Pan worker's `info`), the stand map and the data bundles by their own versions (DD21).

## G · A staging page beside the published one (2026-12-21)

The published site is the branch `gh-pages`, made by `scripts/stream/make_site.sh` (docs/STREAMING.md): the released page at its top. Staging is a second,
whole page in the folder `dev/` of that branch, and `dev.html` at the top, which sends the browser to `dev/` (the address's `?…` and `#…` kept).
- Why a folder and not `dev.html` with its scripts beside it: a service worker answers only pages under its own folder. A page at the top would be answered
  by the RELEASED worker (`sw.js` at the top), page and worker of two builds. In `dev/` the staging page has its own worker, settings and engine.
- `make_site.sh PROJECT OUT [BRANCH] --dev`: writes the page into `OUT/dev/` (with BRANCH: into `dev/` of that branch, everything else on the branch kept
  as it is, and `dev.html` written at the top). Without `--dev` (a release): the top is written anew and `dev/` and `dev.html` on the branch are KEPT.
  Nothing is pushed by the script, as now. PROJECT may differ between the two (staging data).
- The staging page says what it is: `version.json` made by the script carries `"channel": "dev"` and `"build": "<short commit>"` (a release:
  `"channel": "release"`); the page shows "0.2.0 · dev · abc1234" beside its title and a plain "staging" mark that cannot be missed; the tab title too.
- Two pages of one site must not disturb each other: every name the page or its workers keep for the whole site (`caches` names such as `fe-sim` and
  `fe-page`, `localStorage` / `sessionStorage` keys incl. the new `feUI`) carries the page's folder, or is shown not to collide. Read `sw.js`,
  `stream/register.js`, `stream/sim_worker.js` for them.
- The streamed engine has its own warning texts (`public/stream/sim.js`): the reader of A1 covers them too, and its test reads that file as well.
- docs/STREAMING.md says the two commands (stage, release) and what to push; the README names `/dev.html`.
- Check: a test makes a site with a release and then a staging build from fixtures (no network), and reads that the top is unchanged by the staging
  build, `dev/` by the release, and that `dev.html` leads to `dev/` with the query kept.

## Checks

- `node --check` on every script; node tests (new `test/ui_messages.js`, `test/ui_plan.js`): every server and Pan text has a pattern (the test reads the
  Julia sources for `push!(warnings, "…` and fails on one without a pattern), old plans read, FVSjl translation against hand-made expectations, problems.
- `julia -e 'Meta.parseall(read(f, String))'` on every Julia file changed; `test/ui_stands_jsdom.js` and the other node tests still pass.
- A headless walk (`test/ui_usability.py`, Playwright as `test/ui_walkthrough.py` says, `public/` from a plain static server with `?mock=1`, outside
  addresses answered with a grey tile): the start state, a stand chosen, each action made, a run with FVSjl and with a Pan engine, the ring, the messages
  box, the legend, the search, phone width; no console error; screenshots kept for inspection.
- None of these checks starts the Julia server; it is run by hand on its host. Nothing heavy: `nice -n 19`, one or two threads.
