# Changelog

The Explorer's version is in `public/version.json` (and `Project.toml`, kept the same by `test/version.js`). MAJOR: a saved plan, a report or a
bundle of the version before is no longer read. MINOR: something new. PATCH: a fix. The engines and the data have versions of their own.

## 0.6.0 (2026-12-21)

- The report on screen has a look of its own: the map beside the title, the findings as a lead and a card per scenario, charts two to a row,
  a bar at the top with the sections, a Print button, a chip per scenario that lights it everywhere, and two views (per acre; against the first).
- The map's time drives the report: as it plays or its slider moves, the charts are drawn up to that year with each scenario's value, the
  stand structure shows that period and the figures follow; "End" goes back to the end. The plans' cuts and plantings are marked on the charts.
- On paper the report stays plain; its map is one row of small pictures (today once, then each scenario's end), so "At a glance" starts on page 1.

## 0.5.1 (2026-12-21)

- The progress ring is fixed to the window, above everything: it stays in sight wherever the page or a panel is scrolled to.
- The report opens with "The area through time" again, right under its header: the place first, then what happened.

## 0.5.0 (2026-12-21)

- The browser's own AI agent can use the page's commands, where the browser offers them to agents (Chrome, for now behind
  `chrome://flags/#enable-webmcp-testing`; `public/webmcp.js`, `docs/COMMANDS.md`). Elsewhere nothing changes.
- The first time an agent does something on the page, a bar says so, and that what the area, the plan and the results say goes to whoever
  runs that agent. OK leaves a small mark; Stop refuses the agent until Allow again. It lasts while the browser is open.

## 0.4.0 (2026-12-21)

- The downloaded report is redesigned: what happened first, the detail after.
  - It opens with the area in one line and "At a glance": a few sentences worked out from the results (where carbon and standing volume
    end, who removes most wood, what was not done as asked), then a row of figures per scenario. A difference under 2 % reads "about the same".
  - Each plan has a card with its periods on a time line. Lines are named at their ends; removed volume is drawn as bars per period.
  - The run notes and the numbers behind every chart are in the last section, "How the runs were made".
  - Colours are made for white paper (scenarios and species), and scenarios also differ by dash and marker, so a grey print reads.
  - Printed on Letter or A4, no chart, card or table is cut by a page.
- Fix: switching the stands off and on again no longer zooms out to the whole stand map. The map moves only when no stand is in view.

## 0.3.1 (2026-12-21)

- The page's commands find their way. New command `find_stands`: the mapped stands round a point, in the map's view or in a county, by
  size, age and the riparian mark, nearest, largest, oldest or youngest first, each with its number, acres, centre, and miles and direction.
  `set_area` takes the stands found as the area (`find`). `go_to` also goes to a stand by number, to the area chosen or to a box, shifts the
  map some miles towards a direction, and zooms a step in or out. Where the map centre (`go_to`) or a point (`describe_ground`) is not on a
  stand, the answer names the nearest stand within 30 miles, how far and which way.

## 0.3.0 (2026-12-21)

- New: the page's commands (`public/commands.js`, `docs/COMMANDS.md`). What the Explorer does is now also a list of 30 named commands with
  typed inputs, for a program that drives the page for a person (an AI agent): `FECommands.list()` and `FECommands.call(name, inputs)`.
  23 commands are one step of the page each (choose the area, set the plan, run, read the result, set what the map shows); 7 do a whole
  piece of work in one call (`what_if`, `compare_plans`, `set_up`, `look_at`, `plan_from_template`, `snapshot`, `do`). Answers are short
  unless more is asked for, a run answers when it is done, and what is refused is said in the page's own words. Nothing on the page looks
  different, and nothing reaches an agent yet: how one is connected is not built.

## 0.2.9 (2026-12-21)

- The species checklists show each species' name beside its code (FIA's common names; `scripts/species_names.py` makes the table from FIA's
  reference table). The pooled species of a parameter set read "other softwoods, pooled" and "other hardwoods, pooled".

## 0.2.8 (2026-12-21)

- "Basal area by species and diameter" is drawn per acre (ft²/ac, named on the axis), in the panel and in the report. It held the totals of
  the area, so a large area gave numbers with many zeros that ran off the left edge, and its unit said per acre. The left margin of every
  chart now fits its widest label.
- "Harvest as usual" is named "Cut as usual".
- Species are chosen from a dropdown checklist (which trees to cut, what to plant after a cut, the Plant action): "all species" or any of
  the species of the engine in use. A saved plan reads as before.

## 0.2.7 (2026-12-21)

- A compass under the zoom buttons: its needle shows where north is, and a click turns the map north up and looks straight down again.

## 0.2.6 (2026-12-21)

- Fix, streamed form: no scenario ran since 0.2.0 ("the simulation thread failed"). The thread held one name twice, from the staging page's
  change, and stopped before it started. Runs work again; maps and summaries were not affected. The served form was not affected.

## 0.2.5 (2026-12-21)

- The layer added in 0.2.4 is named "Possible forest land" (it was "On the fence"), in the panel, the map legend and the ground readout,
  and its texts are in plain words: cleared recently, not regrown yet; cleared long ago, no trees since; trees on farm land.

## 0.2.4 (2026-12-21)

- "On the fence" (under the map display, beside bare and converted ground): the ground the forest-land rule keeps out while the sources do not
  settle it, as a layer of its own: a recent forest loss under a pasture type (potential forest), ground cleared long ago with no trees since,
  and a farm type that holds trees (orchard, tree farm, trees in pasture). It is offered where the source explains its converted ground. The
  ground readout of the map tools marks such ground "on the fence". Not marked: a tree farm on ground that never read as forest.
- Fix, streamed form: ground "cleared long ago, no trees since" drew grey in the converted layer; it has its colour now, as on the server.

## 0.2.3 (2026-12-21)

- Esri backgrounds back to December 2014 (the last release of each year).
- With an Esri release as the background, the map tools say when the picture at the map's centre was taken (Esri's own record). A release is
  the mosaic as published then: at one place several releases often hold the same picture.
- "Esri pictures at this place" (under the background picker): asks Esri which releases hold a different picture at the map's centre and
  lists them by the day each was taken. Both are asked of Esri by the browser, which already asks it for the tiles of the same place.

## 0.2.2 (2026-12-21)

- More backgrounds: Esri as published in December 2021 and December 2025, and a Sentinel-2 mosaic of every year from 2018 to 2025 (10 m, taken in
  that year: step through them to see a clearing and what grew after it). The picker groups them and says which year is which kind of year.

## 0.2.1 (2026-12-21)

- A fix: the ground at a point (map tools, pins, "no stand here") read "outside the map's ground" everywhere outside Baker County unless a
  vegetation source with land classes was selected. It is now read from a source that covers the point.

## 0.2.0 (2026-12-21)

- The messages of a run in plain words: "About this run" shows first what was not done as asked; what was filled in and how the run was made are folded.
- The progress of a run is a ring at the top of the map, with "7 of 24 stands" and the seconds; the Run button and the tab show the percentage.
- The area's cards show the stands' age and the acres, not the count of inventory plots.
- A line beside Run says what a run will do, or why it cannot start.
- One plan for every engine: one "+ Add action" menu (thinning, clearcut and plant, partial cut, plant, harvest as usual); what an engine cannot do is marked on the action, with a way out.
- The harvest budget of FVSjl is a stand choice of a cut.
- Saved plans carry the Explorer's version and are read by every engine; plans of before are still read.
- The map has a legend of what it shows, a background picker, a dashed outline on riparian stands, and says why there is no stand where you click.
- The page starts where you left it: the county, colouring, background, source and view.
- Find a county by its name, or go to a latitude and longitude.
- The left panel: three steps at the top; vegetation data apart from map display; the FIA plots in their own group.
- "About" shows what the server found and what is off without the missing files; the server's log starts with the same table.
- FE_DEV=1 serves the page's files read anew at every request.
- The version shows under the title, in "About", in reports, saved plans and the server's log; a page older than its server says so.

## 0.1.0

- Everything before versions were kept: the Explorer with FVSjl and the Pan engines, stands, the streamed form.
