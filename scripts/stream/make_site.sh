#!/usr/bin/env bash
# The streamed page as a folder for any static site (GitHub Pages): the page's own files, and which project of Data to Science it reads.
#   bash scripts/stream/make_site.sh PROJECT_ID OUT_FOLDER        (only files under version control are taken; OUT_FOLDER must be new or empty, a .git aside)
set -euo pipefail
id="$1"; out="$2"; here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[[ "$id" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "$id is not a project's id"; exit 1; }
mkdir -p "$out"; [ -z "$(ls -A "$out" | grep -v '^\.git$' || true)" ] || { echo "$out is not empty"; exit 1; }
git -C "$here" ls-files public | while read -r f; do mkdir -p "$out/$(dirname "${f#public/}")"; cp "$here/$f" "$out/${f#public/}"; done
rm -f "$out/data.local.json" "$out/mock_pan.js"; printf '{"mode": "stream", "project": "%s"}\n' "$id" > "$out/data.json"; touch "$out/.nojekyll"
echo "$out: $(find "$out" -type f -not -path '*/.git/*' | wc -l) files, $(du -sh --exclude=.git "$out" | cut -f1)"
