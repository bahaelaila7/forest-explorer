#!/usr/bin/env bash
# The stands bundle: the tiled layer of all counties, its small files, and each county's outlines. FROM: the stands' folder
#   bash scripts/stream/bundle_stands.sh [FROM=<workspace>/standmap/data/fe_stands] [FOLDER=<workspace>/standmap/data/stream] [INFO=what the bundle says of itself, JSON]
# Another stand map (say one cut on the generated vegetation) is another id: the page lists them side by side.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ws="${WORKSPACE:-$(cd "$here/../../../../.." && pwd)}"
from="${1:-$ws/standmap/data/fe_stands}"; out="${2:-$ws/standmap/data/stream}"
about='{"id": "stands-gafl-2022", "type": "stands", "title": "Stands of Georgia and Florida, cut on TreeMap 2022", "order": 10}'; info="${3:-$about}"
raw=("stands.pmtiles=$from/stands.pmtiles"); gz=(); for f in stand_tiles.json index.json counties_overview.geojson counties_outline.geojson; do gz+=("$f=$from/$f"); done
for f in "$from"/[0-9][0-9][0-9][0-9][0-9].geojson; do gz+=("$(basename "$f")=$f"); done
python3 -I "$here/pack_zip.py" "$out" "$info" "${raw[@]}" --gzip "${gz[@]}"
