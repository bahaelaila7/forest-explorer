#!/usr/bin/env bash
# The streamed page as a folder for any static site (GitHub Pages): the page's own files, and which project of Data to Science it reads.
#   bash scripts/stream/make_site.sh PROJECT_ID OUT_FOLDER [BRANCH] [--dev]   (only files under version control are taken; OUT_FOLDER must be new or empty)
# With BRANCH (say gh-pages) the folder is also committed to that branch of this repository: no checkout changes, nothing is pushed.
# --dev (staging, docs/USABILITY.md G): the page goes into OUT_FOLDER/dev/, with dev.html at the top that sends the browser to dev/ (its ?… and #… kept);
#   with BRANCH only dev/ and dev.html of the branch change, everything else on it is kept. A folder and not a page beside the released one: a service
#   worker answers the pages under its own folder only, so the staging page has its own worker, caches and settings.
# Without --dev (a release): the top is written anew; dev/ and dev.html on the branch are KEPT.
# version.json in the folder says what was made: "channel" "dev" or "release" and "build", the short commit of this repository.
# SITE_GIT_DIR: the git directory whose BRANCH is written (default: this repository's). The test (test/site_dev.sh) points it at a throwaway one.
set -euo pipefail
dev=0; args=(); for a in "$@"; do [ "$a" = "--dev" ] && dev=1 || args+=("$a"); done
id="${args[0]:?project id}"; out="${args[1]:?output folder}"; branch="${args[2]:-}"; here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[[ "$id" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "$id is not a project's id"; exit 1; }
mkdir -p "$out"; [ -z "$(ls -A "$out")" ] || { echo "$out is not empty"; exit 1; }
page="$out"; [ "$dev" = 1 ] && page="$out/dev" && mkdir -p "$page"
git -C "$here" ls-files public | while read -r f; do mkdir -p "$page/$(dirname "${f#public/}")"; cp "$here/$f" "$page/${f#public/}"; done
rm -f "$page/data.local.json" "$page/mock_pan.js"; printf '{"mode": "stream", "project": "%s"}\n' "$id" > "$page/data.json"; touch "$out/.nojekyll"
at="$(git -C "$here" rev-parse --short HEAD)"; channel=release; [ "$dev" = 1 ] && channel=dev
ver="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$here/public/version.json")"; day="$(sed -n 's/.*"date": *"\([^"]*\)".*/\1/p' "$here/public/version.json")"
printf '{"version": "%s", "date": "%s", "channel": "%s", "build": "%s"}\n' "$ver" "$day" "$channel" "$at" > "$page/version.json"
if [ "$dev" = 1 ]; then                                          # the address of the staging page: dev.html sends the browser on to dev/, query and fragment kept
  cat > "$out/dev.html" <<'EOF'
<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Forest Explorer · staging</title>
<script>location.replace('dev/' + location.search + location.hash);</script>
<noscript><meta http-equiv="refresh" content="0; url=dev/"></noscript></head>
<body><p>The staging page of the Forest Explorer is at <a href="dev/">dev/</a>.</p></body></html>
EOF
fi
echo "$out: $(find "$out" -type f | wc -l) files, $(du -sh "$out" | cut -f1) ($channel $ver, build $at)"
if [ -n "$branch" ]; then
  dir="${SITE_GIT_DIR:-$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)}"; idx="$(mktemp -u)"; export GIT_INDEX_FILE="$idx"
  old="$(git --git-dir="$dir" rev-parse -q --verify "refs/heads/$branch" || true)"
  if [ "$dev" = 1 ]; then                                        # staging: the branch as it is, its dev/ and dev.html replaced
    if [ -n "$old" ]; then git --git-dir="$dir" read-tree "$old"; git --git-dir="$dir" --work-tree="$out" rm -r -q --cached --ignore-unmatch -- dev dev.html; fi
    git --git-dir="$dir" --work-tree="$out" add -A -f -- dev dev.html .nojekyll
  else                                                           # a release: the top anew, the branch's dev/ and dev.html kept
    git --git-dir="$dir" --work-tree="$out" add -A -f .
    if [ -n "$old" ]; then
      git --git-dir="$dir" rev-parse -q --verify "$old:dev" >/dev/null && git --git-dir="$dir" --work-tree="$out" read-tree --prefix=dev/ "$old:dev"
      line="$(git --git-dir="$dir" ls-tree "$old" dev.html)"; [ -n "$line" ] && git --git-dir="$dir" --work-tree="$out" update-index --add --cacheinfo "$(echo "$line" | awk '{print $1}')" "$(echo "$line" | awk '{print $3}')" dev.html
    fi
  fi
  tree="$(git --git-dir="$dir" write-tree)"; rm -f "$idx"; unset GIT_INDEX_FILE
  [ -n "$old" ] && [ "$(git --git-dir="$dir" rev-parse "$old^{tree}")" = "$tree" ] && { echo "branch $branch holds this already"; exit 0; }
  new="$(git --git-dir="$dir" commit-tree "$tree" ${old:+-p "$old"} -m "Forest Explorer as a static site ($channel $ver), made from $at${TRAILER:+

$TRAILER}")"; git --git-dir="$dir" update-ref "refs/heads/$branch" "$new" ${old:+"$old"}; echo "branch $branch: $(git --git-dir="$dir" log -1 --format='%h %s' "$new")"
fi
