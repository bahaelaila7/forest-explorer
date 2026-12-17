# Forest Explorer without a server

The page reads its data in pieces from files on a static host; the browser does what the server did. Decisions: `DESIGN_DECISIONS.md` DD19.

## 1. Build the bundles (here; about ten minutes, one thread)
`W` = the workspace folder, `D=$W/standmap/data`, `OUT=$D/stream`; Python with rasterio, numpy, dbfread (standmap's), duckdb for the plots (FIA's).

| Bundle | Command (in `scripts/stream/`) | Size |
|---|---|---|
| stands of every county | `bundle_stands.sh` | 2.34 GB |
| TreeMap 2022, Georgia and Florida | `build_source.py treemap <treemap folder> $D/fe_units/gafl_2022/ids.tif $OUT/treemap2022.zip` | 0.60 GB |
| AlphaEarth map, measured stand tables | `build_source.py source $D/fe_raster/gafl_2022 $OUT/ae-gafl-2022.zip` | 0.39 GB |
| AlphaEarth map, stand statistics | `build_source.py source $D/fe_units/gafl_2022 $OUT/aes-gafl-2022.zip` | 2.15 GB |
| the same, Baker County 2025 | `build_source.py source $D/fe_units/baker_2025 $OUT/aes-baker-2025.zip` | 0.08 GB |
| FIA plots and trajectories | `build_fia.py $OUT/fia_plots.zip curated=<fia_truth_r4.duckdb> nimiwae=<nimiwae_ga.duckdb> nimiwae_draw=... nimiwae_tg=...` | 0.14 GB |
| prototype layers | `bundle_prototypes.py <public folder> $OUT/prototypes.zip` | 0.11 GB |

The large rasters compress slowly on one thread: `build_source.py rasters` makes them on another machine (THREADS=n), then give their folder as the last argument.

## 2. Try it here
`python3 -I scripts/stream/range_server.py $OUT 9009` (the stand-in for the bucket) and `python3 -I scripts/stream/range_server.py public 9010` (the page), then open `http://localhost:9010/index.html?data=data.local.json`. A service worker needs https or localhost.

## 3. Put it on a host
Data to Science: make the preview (`preview.tif`, a small picture of the basal area, made with the bundles), then run `scripts/stream/upload_d2s.py $OUT` in your own terminal (its head says how). Start with one small bundle (`--only aes-baker-2025.zip`) to see that the site takes it. Then press Publish on the project's page; the zips are copied to the public bucket only where the raw data are linked to the data product.

Any host that answers byte ranges to other origins will do. Then write its address and the files' paths in `public/data.json` (as `data.local.json`, `"mode": "stream"`), and serve `public/` from any static site over https.

After Publish, `python3 scripts/stream/point_at_d2s.py <project page address> $OUT` finds the bundles in the bucket and writes `public/data.d2s.json`; open the page with `?data=data.d2s.json`.

## Tests
- `node test/stream_zipstore.js <url of a zip> <folder> <names>`: pieces of members, byte for byte.
- `julia --project=. --threads=1 test/stream_reference.jl REF`, then `node test/stream_engine.js REF http://127.0.0.1:9009/`: the browser's answers against the server's functions.
- `test/ui_stream.py <bundles folder> [shots]`: the real page in headless Chromium.
