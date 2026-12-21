#!/usr/bin/env bash
# The staging page beside the released one (docs/USABILITY.md G), checked on a THROWAWAY git repository: no network, nothing of this repository's
# branches is touched (make_site.sh writes the branch of SITE_GIT_DIR). A release, then a staging build, then a release again:
#   the staging build leaves the top as it was, a release leaves dev/ and dev.html as they were, dev.html leads to dev/ with ?… and #… kept,
#   and version.json says the channel and the build.
#   bash test/site_dev.sh SCRATCH_DIR        PASS / FAIL lines, exit 1 on any FAIL
set -euo pipefail
scratch="${1:?a scratch folder (it is made; a folder site_dev in it is replaced)}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; make="$here/scripts/stream/make_site.sh"
w="$scratch/site_dev"; rm -rf "$w"; mkdir -p "$w"; git init -q --bare "$w/repo.git"
export SITE_GIT_DIR="$w/repo.git" TRAILER="test" GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@localhost GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@localhost; G() { git --git-dir="$SITE_GIT_DIR" "$@"; }
A=11111111-2222-3333-4444-555555555555; B=66666666-7777-8888-9999-000000000000; C=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee
bad=0; check() { if [ "$2" = 1 ]; then echo "PASS  $1"; else echo "FAIL  $1${3:+  — $3}"; bad=1; fi; }
top() { G ls-tree "$1" | grep -v -P '\t(dev|dev\.html)$' | sort; }      # the branch's top, dev/ and dev.html aside
own0="$(git -C "$here" for-each-ref refs/heads)"                 # this repository's branches, to see that none changed
bash "$make" "$A" "$w/rel1" gh-pages >/dev/null
r1="$(G rev-parse gh-pages)"
check 'a release: the page at the top, no dev/' "$( [ -n "$(G ls-tree "$r1" index.html)" ] && [ -z "$(G ls-tree "$r1" dev)" ] && echo 1)"
check 'a release says channel "release" and its build' "$(G show "$r1:version.json" | grep -q '"channel": "release", "build": "[0-9a-f]\{7,\}"' && echo 1)" "$(G show "$r1:version.json")"
again="$(bash "$make" "$A" "$w/rel1b" gh-pages)"
check 'the same release again changes nothing' "$( [[ "$again" == *'holds this already'* ]] && [ "$(G rev-parse gh-pages)" = "$r1" ] && echo 1)" "$again"
bash "$make" "$B" "$w/dev1" gh-pages --dev >/dev/null
d1="$(G rev-parse gh-pages)"
check 'staging: the top is as the release left it' "$( [ "$(top "$r1")" = "$(top "$d1")" ] && echo 1)"
check 'staging: dev/ holds a whole page with its own worker and settings (project B)' "$( [ -n "$(G ls-tree "$d1" dev/index.html)" ] && [ -n "$(G ls-tree "$d1" dev/sw.js)" ] && G show "$d1:dev/data.json" | grep -q "$B" && echo 1)"
check 'staging says channel "dev" and its build' "$(G show "$d1:dev/version.json" | grep -q '"channel": "dev", "build": "[0-9a-f]\{7,\}"' && echo 1)" "$(G show "$d1:dev/version.json")"
check 'the released page still reads project A' "$(G show "$d1:data.json" | grep -q "$A" && echo 1)"
G show "$d1:dev.html" > "$w/dev.html"
go="$(node -e '
  const html = require("fs").readFileSync(process.argv[1], "utf8"), js = /<script>([\s\S]*?)<\/script>/.exec(html)[1]; let went = null;
  new Function("location", js)({ search: "?project=abc&x=1", hash: "#map", replace: u => { went = u; } }); console.log(went);' "$w/dev.html")"
check 'dev.html leads to dev/ with the query and the fragment kept' "$( [ "$go" = 'dev/?project=abc&x=1#map' ] && echo 1)" "$go"
check 'dev.html without scripts: a refresh to dev/' "$(grep -q 'http-equiv="refresh" content="0; url=dev/"' "$w/dev.html" && echo 1)"
bash "$make" "$C" "$w/rel2" gh-pages >/dev/null                 # a new release, of another project: its top differs
r2="$(G rev-parse gh-pages)"
check 'a release after staging keeps dev/ and dev.html as they were' "$( [ "$(G rev-parse "$d1:dev")" = "$(G rev-parse "$r2:dev")" ] && [ "$(G rev-parse "$d1:dev.html")" = "$(G rev-parse "$r2:dev.html")" ] && echo 1)"
check 'the release writes the top anew (project C), the rest of the top as before' "$(G show "$r2:data.json" | grep -q "$C" && [ "$(top "$r1" | grep -v -P '\tdata\.json$')" = "$(top "$r2" | grep -v -P '\tdata\.json$')" ] && echo 1)"
check 'the branch has three commits, each on the one before' "$( [ "$(G rev-list --count gh-pages)" = 3 ] && [ "$(G rev-parse "$r2^")" = "$d1" ] && echo 1)"
check "no branch of this page's own repository changed" "$( [ "$own0" = "$(git -C "$here" for-each-ref refs/heads)" ] && echo 1)"
[ "$bad" = 0 ] && echo SITE_DEV_DONE || echo SITE_DEV_FAILED; exit "$bad"
