#!/usr/bin/env bash
# Assembles a page of the showcase (docs/showcase/<page>) with the viewer's build into a static
# site (a folder which a static server serves, such as site/ after `zensical build`):
#
# - the page (index.html) in <site>/showcase/<page>/, with the viewer, built here
#   (`npm run build`), in <page>/viewer/;
# - the colour scheme and styles every page loads from the folder above it,
#   docs/showcase/page.js and docs/showcase/page.css, in <site>/showcase/, as the site's build puts
#   them there;
# - the viewer's icons (favicons, touch icon, web manifest), docs/assets/brand/voxstrata-viewer, in
#   <site>/assets/brand/voxstrata-viewer/, where the site's build puts them and every page links
#   them.
#
# The pages and what they take:
#
# - app (the viewer's page), app3d (the 3D example) and vessels (the vessel tree example): one
#   result/4 store, example=<result.zarr>, copied to <page>/example/result.zarr, which the page
#   opens by default;
# - trees (the cube trees): geometry/1 stores of `voxstrata import`, one or more <name>=<geometry.zarr>
#   (cube-quad-10 ... cube-quad-100000), each copied to <page>/<name>/geometry.zarr, which the
#   page's choice of the set opens;
# - voxel (the voxel example): result/5 stores of the voxel engine, example=<result.zarr> and any
#   further <name>=<result.zarr>, each copied to <page>/<name>/result.zarr (which
#   `?result=<name>/result.zarr` opens there);
# - lobule and hcc (the live pages): no store; the browser build of the @voxstrata/wasm the viewer
#   pins (node_modules/@voxstrata/wasm): its JavaScript glue voxstrata.mjs with its kernel pool
#   (pool.mjs, kernel-worker.mjs), sbmlsim-core's compile.mjs and kernel.mjs in sbmlsim-core/,
#   voxstrata.wasm, sbmlsim-core's compiler.wasm and mathlib.wasm, and the page's inputs of the
#   package's live/ (the SBML of the SPT cell model; the HCC scenes, studies, SBML and
#   compositions); the package's license as LICENSE-voxstrata (its LICENSE, to which its notice
#   refers), its third-party notice LICENSE-THIRD-PARTY and the license texts of Mmg it names
#   (GPL-3.0.txt, LGPL-3.0.txt), beside the modules they cover; and the service
#   worker coi.js, which makes the page cross-origin isolated (docs/showcase/lobule/coi.js), and
#   for lobule its simulation worker worker.mjs.
#
# Usage: scripts/bundle.sh <site dir> <page> [<name>=<store> ...]
# Needs: the viewer's packages (npm ci), @voxstrata/wasm among them. The build runs in a process
# group of its own, which ends with the script on INT, TERM and HUP: the end-to-end tests run it
# with a time limit.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
USAGE="usage: scripts/bundle.sh <site dir> <page> [<name>=<store> ...]"
SITE="${1:?$USAGE}"
PAGE="${2:?$USAGE}"
shift 2
STORES=("$@")
SHOWCASE="$ROOT/docs/showcase"
PKG="$ROOT/node_modules/@voxstrata/wasm"
[[ "$PAGE" =~ ^[a-z0-9]+$ && -f "$SHOWCASE/$PAGE/index.html" ]] || {
  echo "no page docs/showcase/$PAGE/index.html (app, app3d, vessels, trees, voxel, lobule or hcc)" >&2
  exit 2
}
[[ -d "$ROOT/node_modules" ]] || { echo "no node_modules: run npm ci" >&2; exit 2; }

# <name>=<store>: a name of a-z, 0-9 and -, not viewer (the folder of the build), each once
# (the folder <page>/<name>/ of its store)
declare -A named=()
for store in "${STORES[@]}"; do
  name="${store%%=*}"
  [[ "$store" == *=* && "$name" =~ ^[a-z0-9][a-z0-9-]*$ && "$name" != viewer ]] || {
    echo "not <name>=<store> of a name of a-z, 0-9 and -, nor viewer: $store" >&2
    exit 2
  }
  [[ -z "${named[$name]:-}" ]] || { echo "the store name $name is given twice" >&2; exit 2; }
  named[$name]=1
  [[ -f "${store#*=}/zarr.json" ]] || { echo "no store at ${store#*=} (no zarr.json)" >&2; exit 2; }
done

# a store's contract: result/4 holds it in the root attribute "version", result/5 in "contract",
# geometry/1 in "format"
has_contract() {
  grep -q "\"$1\": *\"$2\"" "$3/zarr.json"
}
case "$PAGE" in
  app | app3d | vessels)
    [[ ${#STORES[@]} -eq 1 && "${STORES[0]%%=*}" == example ]] ||
      { echo "the page $PAGE takes one store, example=<result.zarr>" >&2; exit 2; }
    has_contract version result/4 "${STORES[0]#*=}" || {
      echo "no result/4 store at ${STORES[0]#*=} (another version in zarr.json: rerun the study)" >&2
      exit 2
    }
    ;;
  trees)
    [[ ${#STORES[@]} -ge 1 ]] ||
      { echo "the page trees takes the stores <name>=<geometry.zarr>" >&2; exit 2; }
    for store in "${STORES[@]}"; do
      has_contract format geometry/1 "${store#*=}" || {
        echo "no geometry/1 store at ${store#*=} (another format in zarr.json: a result store takes no part here)" >&2
        exit 2
      }
    done
    ;;
  voxel)
    [[ " ${STORES[*]%%=*} " == *" example "* ]] ||
      { echo "the page voxel takes example=<result.zarr> and further stores" >&2; exit 2; }
    for store in "${STORES[@]}"; do
      has_contract contract result/5 "${store#*=}" || {
        echo "no result/5 store at ${store#*=} (another contract in zarr.json: rerun the study)" >&2
        exit 2
      }
    done
    ;;
  lobule | hcc)
    [[ ${#STORES[@]} -eq 0 ]] || { echo "the live page $PAGE takes no store" >&2; exit 2; }
    files=(
      "$PKG/voxstrata.wasm"
      "$PKG/voxstrata.mjs"
      "$PKG/pool.mjs"
      "$PKG/kernel-worker.mjs"
      "$PKG/sbmlsim-core/compiler.wasm"
      "$PKG/sbmlsim-core/mathlib.wasm"
      "$PKG/sbmlsim-core/compile.mjs"
      "$PKG/sbmlsim-core/kernel.mjs"
      "$PKG/live/spt_liver_cell.xml"
      "$PKG/live/hcc/exclusive/scene.json"
      "$PKG/LICENSE"
      "$PKG/LICENSE-THIRD-PARTY"
      "$PKG/GPL-3.0.txt"
      "$PKG/LGPL-3.0.txt"
    )
    for file in "${files[@]}"; do
      [[ -f "$file" ]] || { echo "no $file: run npm ci" >&2; exit 2; }
    done
    ;;
esac

# the build in the background, in a process group of its own (job control), waited for: a signal
# reaches the traps at once, and the group's end takes the build's processes with it
build=
trap '[[ -z $build ]] || kill -TERM -- "-$build" 2>/dev/null || true' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
set -m
npm run build --prefix "$ROOT" --silent >/dev/null &
build=$!
set +m
wait "$build"
build=

OUT="$SITE/showcase/$PAGE"
mkdir -p "$OUT"
rm -rf "$OUT/viewer"
cp -R "$ROOT/dist" "$OUT/viewer"
cp "$SHOWCASE/$PAGE/index.html" "$OUT/"
cp "$SHOWCASE/page.js" "$SHOWCASE/page.css" "$SITE/showcase/"
mkdir -p "$SITE/assets/brand"
rm -rf "$SITE/assets/brand/voxstrata-viewer"
cp -R "$ROOT/docs/assets/brand/voxstrata-viewer" "$SITE/assets/brand/"
folder=result.zarr
[[ "$PAGE" != trees ]] || folder=geometry.zarr
for store in "${STORES[@]}"; do
  name="${store%%=*}"
  rm -rf "${OUT:?}/$name"
  mkdir -p "$OUT/$name"
  cp -R "${store#*=}" "$OUT/$name/$folder"
done
if [[ "$PAGE" == lobule || "$PAGE" == hcc ]]; then
  mkdir -p "$OUT/sbmlsim-core"
  cp "$SHOWCASE/lobule/coi.js" "$OUT/"
  cp "$PKG"/{voxstrata.mjs,pool.mjs,kernel-worker.mjs,voxstrata.wasm} "$OUT/"
  cp "$PKG/sbmlsim-core/compile.mjs" "$PKG/sbmlsim-core/kernel.mjs" "$OUT/sbmlsim-core/"
  cp "$PKG/sbmlsim-core/compiler.wasm" "$PKG/sbmlsim-core/mathlib.wasm" "$OUT/"
  cp "$PKG/LICENSE" "$OUT/LICENSE-voxstrata"
  cp "$PKG"/{LICENSE-THIRD-PARTY,GPL-3.0.txt,LGPL-3.0.txt} "$OUT/"
fi
if [[ "$PAGE" == lobule ]]; then
  cp "$SHOWCASE/lobule/worker.mjs" "$PKG/live/spt_liver_cell.xml" "$OUT/"
fi
# the HCC inputs are pinned generated fixtures of voxstrata-models; the page's controls change a
# copy, never the source model
if [[ "$PAGE" == hcc ]]; then
  cp "$PKG"/live/hcc/{scene.json,4nM.study.json,hcc_lenvatinib.xml,composition.json} "$OUT/"
  mkdir -p "$OUT/exclusive"
  cp "$PKG"/live/hcc/exclusive/{scene.json,4nM.study.json,hcc_exclusive.xml,composition.json} \
    "$OUT/exclusive/"
fi
echo "the page $PAGE in $OUT ($(du -sh "$OUT" | cut -f1))"
