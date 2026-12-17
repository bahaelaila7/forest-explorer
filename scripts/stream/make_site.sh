#!/usr/bin/env bash
# The streamed page as a folder for any static site (GitHub Pages): the page's own files, and which project of Data to Science it reads.
#   bash scripts/stream/make_site.sh PROJECT_ID OUT_FOLDER [BRANCH]   (only files under version control are taken; OUT_FOLDER must be new or empty)
# With BRANCH (say gh-pages) the folder is also committed to that branch of this repository, which holds nothing else: no checkout changes, nothing is pushed.
set -euo pipefail
id="$1"; out="$2"; here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[[ "$id" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "$id is not a project's id"; exit 1; }
mkdir -p "$out"; [ -z "$(ls -A "$out")" ] || { echo "$out is not empty"; exit 1; }
git -C "$here" ls-files public | while read -r f; do mkdir -p "$out/$(dirname "${f#public/}")"; cp "$here/$f" "$out/${f#public/}"; done
rm -f "$out/data.local.json" "$out/mock_pan.js"; printf '{"mode": "stream", "project": "%s"}\n' "$id" > "$out/data.json"; touch "$out/.nojekyll"
echo "$out: $(find "$out" -type f | wc -l) files, $(du -sh "$out" | cut -f1)"
if [ -n "${3:-}" ]; then
  at="$(git -C "$here" rev-parse --short HEAD)"; idx="$(mktemp -u)"; dir="$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)"; export GIT_INDEX_FILE="$idx"
  git --git-dir="$dir" --work-tree="$out" add -A -f .; tree="$(git --git-dir="$dir" write-tree)"; rm -f "$idx"; unset GIT_INDEX_FILE
  old="$(git --git-dir="$dir" rev-parse -q --verify "refs/heads/$3" || true)"; [ -n "$old" ] && [ "$(git --git-dir="$dir" rev-parse "$old^{tree}")" = "$tree" ] && { echo "branch $3 holds this already"; exit 0; }
  new="$(git --git-dir="$dir" commit-tree "$tree" ${old:+-p "$old"} -m "Forest Explorer as a static site, made from $at${TRAILER:+

$TRAILER}")"; git --git-dir="$dir" update-ref "refs/heads/$3" "$new" ${old:+"$old"}; echo "branch $3: $(git --git-dir="$dir" log -1 --format='%h %s' "$new")"
fi
