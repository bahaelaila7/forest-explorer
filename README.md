# Forest Growth Explorer

Localhost web app that displays the USFS **TreeMap 2022 CONUS** raster, lets the user
draw/upload an AOI polygon, resolves each forested pixel to its FIA plot, simulates
forest growth with **FVSjl** (as a black box), and shows aggregated species / DBH-class
distributions of biomass, volume, and carbon over a projection — with a time-slider map.

## Run

```sh
./serve.sh                 # https://<this machine's address>:8087 from the network (printed at start)
HOST=127.0.0.1 ./serve.sh  # this machine only;  HTTPS=0 for plain HTTP;  plain HTTP is always on 127.0.0.1:PORT+1 under HTTPS
#   HTTPS=1 uses TLS_CERT / TLS_KEY (PEM) or makes a self-signed .tls/fe.crt (add names with TLS_SAN="DNS:x,IP:y"); see tls_setup.sh
```

`serve.sh` derives every path from its own location — nothing absolute is baked in:

- **Julia depot** — honors an existing `$JULIA_DEPOT_PATH`, else defaults to the
  **persistent** depot beside the workspace (`<workspace>/.julia_depot`). `~/.julia`
  under `$HOME` is wiped on restart; only the workspace volume persists, so the app's
  packages must live in the persistent depot. First run there needs
  `julia --project=. -e 'using Pkg; Pkg.instantiate()'` (with that depot exported).
- **Data dir** — honors `$TREEMAP_DATA`, else resolved by `default_datadir()`
  (env → module-relative default). Override: `TREEMAP_DATA=/path ./serve.sh`.

**What the server found.** At the start the log holds one table of every data folder and file the server looks for: found or missing,
the path, and what is off without it. The same is served as JSON at `/api/health`, and the page's "About" shows it.

**Changing the page without a restart.** `FE_DEV=1 ./serve_pan.sh` (or `./serve.sh`) serves the files of `public/` read anew at every request
(Oxygen's `dynamicfiles`), so an edited script shows at the next reload. A file added after the start still needs a restart. Off by default: the
files are then read once, at the start.

**The published page and its staging page.** The streamed form is published on the branch `gh-pages`; the next version can be put up beside it,
at `<site>/dev.html`, before it is released (docs/STREAMING.md: `scripts/stream/make_site.sh … --dev`). The version is in `public/version.json`;
the changes in `CHANGELOG.md`.

## Layout
- `src/`      — Julia backend (raster IO, AOI clip, plot resolver, FVSjl adapter, HTTP API)
- `public/`   — static frontend (MapLibre GL + charts)
- `data/`     — placeholder; real data lives OUTSIDE the repo (see below)
- `test/`     — `smoke.jl` end-to-end check

## Data (outside this repo)
TreeMap 2022 CONUS raster + tree table live under the data dir (default a `treemap/`
sibling of the repo; 4.5 GB source zip RDS-2025-0032 from the USFS Research Data
Archive), deliberately **outside** the FVSjl git tree. The tm_id → PLT_CN crosswalk is
the raster attribute table (`.tif.vat.dbf`) shipped with the GeoTIFF — which also carries
precomputed cycle-0 stand state (BA/QMD/TPA/volume/biomass/carbon); per-tree attributes
are in `TreeMap2022_CONUS_Tree_Table.csv` (the FVS tree list).

## Simulate boundary
Single adapter: `simulate(plotInputs, scenario, cycles) -> per-cycle metrics`.
FVSjl sits behind it; the same contract is what a future wasm FVSjl fulfils in-browser.

## Attribution

Forest Explorer was created and is maintained by **BahaaEddin AlAila**. It builds on the work of others:

- **Growth models**: [FVSjl](https://github.com/bahaelaila7/FVSjl), a port of the USDA Forest Service's Forest Vegetation Simulator and
  National Volume Estimator Library; and Pan, whose succession models re-implement the LANDIS-II extensions Biomass Succession and
  PnET-Succession. The papers behind them are named in [PAN.md](PAN.md).
- **Data**: TreeMap 2022 CONUS (RDS-2025-0032, USFS Research Data Archive) and the Forest Inventory and Analysis (FIA) database of the USDA
  Forest Service; the other data sets are named in [PAN.md](PAN.md). Data keep the terms of their providers.
- **Libraries in the page**: MapLibre GL JS, PMTiles and fflate; their licenses are in
  [public/vendor/LICENSES.txt](public/vendor/LICENSES.txt).

Forest Explorer is not produced, endorsed or supported by the USDA Forest Service.

## How to cite

GitHub's "Cite this repository" button gives a ready citation, taken from [CITATION.cff](CITATION.cff). In BibTeX:

```bibtex
@software{alaila_forest_explorer,
  author  = {AlAila, BahaaEddin},
  title   = {Forest Explorer: a map-based explorer of forest growth and management scenarios},
  year    = {2026},
  version = {0.6.0},
  url     = {https://github.com/bahaelaila7/forest-explorer}
}
```

Name the version you used, and cite the growth model you ran and the data as well.

## License

Forest Explorer is released under the [MIT License](LICENSE). The libraries and data named above keep their own terms.
