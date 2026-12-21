# Forest Explorer without a server

The page reads its data in pieces from files on a static host; the browser does what the server did. Decisions: `DESIGN_DECISIONS.md` DD19.

## 1. Build the bundles (here; about ten minutes, one thread)
`W` = the workspace folder, `D=$W/standmap/data`, `OUT=$D/stream`; Python with rasterio, numpy, dbfread (standmap's), duckdb for the plots (FIA's).

| Bundle | Command (in `scripts/stream/`) | Size |
|---|---|---|
| stands of every county, cut on TreeMap | `bundle_stands.sh $D/fe_staging/stands_gaflmr $OUT "$(cat stands_treemap.json)"` | |
| the same, cut on the generated vegetation (the page opens on it) | `bundle_stands.sh $D/fe_staging/stands_gaflr $OUT "$(cat stands_genveg.json)"` | |
| TreeMap 2022, Georgia and Florida | `ORDER=10 build_source.py treemap <treemap folder> $D/fe_units/gafl_2022/ids.tif $OUT` | 0.60 GB |
| AlphaEarth map, measured stand tables | `ORDER=20 build_source.py source $D/fe_raster/gafl_2022 $OUT` | 0.39 GB |
| AlphaEarth map, stand statistics | `ORDER=30 build_source.py source $D/fe_units/gafl_2022 $OUT` | 2.15 GB |
| the same, Baker County 2025 | `ORDER=40 build_source.py source $D/fe_units/baker_2025 $OUT` | 0.08 GB |
| FIA plots and trajectories | `build_fia.py $OUT curated=<fia_truth_r4.duckdb> nimiwae=<nimiwae_ga.duckdb> nimiwae_draw=... nimiwae_tg=...` | 0.14 GB |
| prototype layers | `bundle_prototypes.py <public folder> $OUT` | 0.11 GB |

The large rasters compress slowly on one thread: `build_source.py rasters` makes them on another machine (THREADS=n), then give their folder as the last argument.

## 2. What a bundle says of itself
The page names no layer. It lists the zips at the place it is given and reads the `bundle.json` in each:

```
{"format": 1, "id": "aes-gafl-2022", "version": "2026-12-17", "type": "raster", "title": "...", "order": 30,
 "attributes": [{"name": "balive", "label": "Live basal area", "units": "ft2/ac", "lo": 0, "hi": 250, "cmap": "viridis"}, ...]}
```

- The file is called `<id>_v<version>.zip`. The version is the day it was made (`VERSION=2026-12-17b` for a second one of a day). Of one id the newest counts; remove the newest from the host and the one before shows again.
- `type`: `raster` (a map to colour, to summarise an area on), `stands` (polygons by county and as tiles), `fia` (plots and trajectories), `prototypes` (any GeoJSON or picture layers; `proto/manifest.json` in it holds their titles, colours and fields).
- `order`: the place in the list, the least first. `attributes`: the numbers a raster can be coloured by. `colors` (stands): numbers of the stands which the page does not know of itself, `{name, label, units, lo, hi}`.
- **What the page opens on**: the first stand map (the least `order`), coloured by its vegetation, and the raster source that this stand map names as its `source` (the one its stands' numbers were read from). Without a stand map: the first raster. `about`: the stand map's own text in the panel.
- **No change of the page is needed** for a new version, a new raster, a further stand map (a TreeMap one beside a generated one), a new number to colour by, or new prototype layers. A new TYPE of layer, or other members inside a known type, needs the page to learn it; a bundle of a type or format it does not know is passed over.

## 3. Try it here
`python3 -I scripts/stream/range_server.py $OUT 9009` (the stand-in for the bucket) and `python3 -I scripts/stream/range_server.py public 9010` (the page), then open `http://localhost:9010/index.html?data=data.local.json`. A service worker needs https or localhost.

## 4. Put it on a host
**Data to Science.** Make `preview.tif` (a small picture of the basal area, kept beside the bundles), then run `scripts/stream/upload_d2s.py $OUT` in your own terminal (its head says how). Start with one small bundle (`--only aes-baker-2025_v2026-12-17.zip`) to see that the site takes it. Then Manage STAC on the project's page: tick "Include raw data" on the item (without it the zips are not copied to the public bucket), choose a licence, look at the contact name and email it would publish, Publish. (Done 2026-12-17 with Baker County: in the bucket at once, the page read it.) Open the page with `?project=<the project's id>` (the long code in the project's address), or write `{"mode": "stream", "project": "<id>"}` in `public/data.json`.
After a new version: upload it (the same command sends only what is not there). Then, on the project's Manage STAC page, "Include raw data" ticked, press Update Catalog: by the site's code it copies the files not yet in the bucket. A file on the platform is not public before that: `upload_d2s.py $OUT --check <project's id>` says which files the page can read.

**The page itself on GitHub Pages** (or any static https site, in a folder of it too): `bash scripts/stream/make_site.sh <project id> <empty folder>` writes the page's 28 files (1.4 MB, its settings pointing at the project, `.nojekyll`). With `gh-pages` as a third word the folder is committed to that branch of this repository (Pages serves only a branch's top folder or `/docs`, so not `public/` where it stands): then `git push origin gh-pages`, and once: Settings, Pages, Deploy from a branch, `gh-pages`, `/ (root)`. A new version of a LAYER needs nothing there; a new version of the PAGE is this again.

**A staging page beside the published one** (docs/USABILITY.md G): the next version is put up in the folder `dev/` of the same branch, with `dev.html` at the top that sends the browser to `dev/` (its `?…` and `#…` kept); it is a folder because a service worker answers only the pages under its own folder. Two commands, nothing pushed by either:

```sh
bash scripts/stream/make_site.sh <project id> <empty folder> gh-pages --dev   # stage: only dev/ and dev.html of the branch change
bash scripts/stream/make_site.sh <project id> <empty folder> gh-pages         # release: the top anew; dev/ and dev.html are kept
git push origin gh-pages                                                       # then: <site>/dev.html is the staging page, <site>/ the released one
```

The `version.json` each writes says `"channel": "dev"` or `"release"` and `"build"`, the short commit; the staging page shows "0.2.0 · dev · abc1234" under its title, a "staging" mark and "[staging]" in the tab's title. What the browser keeps for the site (the settings in localStorage, the caches of the page and of the pictures) is named with the page's folder (`stream/register.js` `feName`; `sw.js`, `stream/sim_worker.js` the same rule), so that the two pages on one origin do not read or wipe each other's. `test/site_dev.sh <scratch folder>` checks this on a throwaway repository (`SITE_GIT_DIR` points the script at it).

**Any other host** that answers byte ranges to other origins: `{"mode": "stream", "list": "<address of an S3 listing>"}`, or without a listing `{"mode": "stream", "base": "<address>", "files": ["<zip>", ...]}`. Serve `public/` from any static site over https.

## 5. Simulations in the browser
The page runs an engine itself when three things are there; without them it shows maps and summaries only.

| What | Where | Made by |
|---|---|---|
| the engine (WebAssembly), its tables, parameter sets and samples | the site: `public/engine/` | the Pan repository's `wasm/build.sh`, then `scripts/stream/bring_engine.py` |
| the ground: ecoregion, owner, site class, soil, climate, CO2 | a bundle of type `place` | `build_place.py LIKE.tif $OUT` (LIKE: a source's `ids.tif`) |
| the trees of a raster source or of a stand map | a bundle of type `trees`; `for` names the source or the map | `build_trees.py source SOURCE_FOLDER $OUT`, `build_trees.py stands STANDS_FOLDER MAP_ID TITLE $OUT` |

TreeMap's trees file (`trees-treemap2022`) is made in three steps: `build_trees.py cns VAT.dbf TREEMAP_BUNDLE CNS.txt` (its plot numbers); the Pan repository's
`tools/wasm_plot_tables.jl CNS.txt TABLE.json` (their curated records; once with `PAN_FIA_DB` at the truth database, once at FIADB.duckdb for what that lacks) and
standmap's `scripts/g69_treemap_tables.py` (their stand tables); `build_trees.py plots TRUTH.json,FIADB.json VAT.dbf TREEMAP_BUNDLE $OUT STANDS.json`.

A stand of the map is read from the data source, micro-stand by micro-stand, as in the local Explorer; only under a source of *stand statistics* does it take
its own tree table. So the large `trees-stands-...` bundles are needed for those sources alone.

How a run goes: `stream/register.js` hands `/api/simulate`, `/api/pan/...`, `/api/rx_rules` to a background thread (`stream/sim_worker.js`). That thread
(`stream/sim.js`) finds the trees and the ground of every polygon by the rules of `src/Server.jl`, gives the runs to up to eight threads of the engine
(`stream/engine_worker.js`), and sums the answers as the server does. The pictures of an area's run are kept in the browser's cache, the last twelve runs.
Nothing leaves the browser but the byte ranges it asks of the data.

Differences from the local Explorer: no FVSjl, no HBAD 1 to 3; the ecoregion is read from a 30 m raster of EPA's polygons (the server asks the polygons
themselves: they can differ within 30 m of a border); the soil is kept to 0.0001 of volume.

## 6. As an app, and without a network
The page can be installed from the browser's menu (`manifest.webmanifest`, `icons/`). Its own files and the engine are kept at the first visit, so it opens
without a network; the maps and the trees need one. A zipped shapefile (NAD 83 or WGS 84; longitude and latitude, State Plane, UTM, Albers, Lambert, Web
Mercator) is read in the browser (`stream/shapefile.js`).

## Tests
- `node test/stream_catalogue.js`: which bundles the page takes (versions, strangers, unknown types).
- `node test/stream_png.js OUT.png`: the tiles' PNG writer (no canvas: browsers guarding against fingerprinting scramble it in a worker).
- `python3 -I test/test_upload_d2s.py`: the upload against a stand-in for d2spy.
- `node test/stream_zipstore.js <url of a zip> <folder> <names>`: pieces of members, byte for byte.
- `julia --project=. --threads=1 test/stream_reference.jl REF`, then `node test/stream_engine.js REF http://127.0.0.1:9009/`: the browser's answers against the server's functions.
- `test/ui_stream.py <bundles folder> [shots]`: the real page in headless Chromium.
- `node test/stream_sim.js http://127.0.0.1:9009 <workspace> 12003 13049`: the trees, the ground and the sums of a run against the files they were made from, without the engine.
- `<python with geopandas> -I test/stream_upload.py`: uploaded shapefiles in ten coordinate systems against PROJ.
- `test/ui_sim.py BUNDLES SHOTS` (as `ui_stream.py`): the published form of the page, in a subfolder: runs, both harvest models, climate, pictures, report, upload, no network, missing files.
