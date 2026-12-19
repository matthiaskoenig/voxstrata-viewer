# Development

This repository holds the viewer of voxstrata's results, its showcase pages and this site. What it
takes of the simulator it takes from two packages, pinned exactly in `package.json`:
`@voxstrata/contract` (a devDependency: the schemas, the types and the golden stores of the
formats) and `@voxstrata/wasm` (a dependency: the browser build of the live pages). A new release
of either is taken by changing its pin and running `npm install`. The simulator is
[matthiaskoenig/voxstrata](https://github.com/matthiaskoenig/voxstrata); the studies and scripts
named below by `testdata/...` or `scripts/examples/...` are its own.

## Checks

The viewer needs Node 22.18 or later, which runs the TypeScript of `scripts/` as it is:

```bash
npm ci
npm run lint        # eslint and prettier
npm run typecheck   # vue-tsc
npm test            # vitest
npx playwright install chromium
npm run e2e         # Playwright: Chromium with WebGPU on SwiftShader
```

On a machine that is shared with simulations, confine them to the first ten CPUs at a lower
priority, as the simulator's development page asks of every check:

```bash
taskset -c 0-9 nice -n 10 npm test
taskset -c 0-9 nice -n 10 npm run e2e
```

No test needs the simulator, its native binary or a checkout of it. What voxstrata writes the
tests take from the pinned `@voxstrata/contract`: its golden stores (`golden/<case>/result.zarr`,
found by `goldenDir` of `test/golden.ts`), its types and its schemas. `test/contract.test.ts` opens
every case of its manifest with the reader of its format and holds the formats the viewer reads
(`FORMATS_READ` of `src/source/open.ts`) to the contract's; `test/contract-types.test.ts` holds the
viewer's types of the run's record and of a voxel store's root to the contract's (checked by tsc,
as a test). The end-to-end tests' global setup (`e2e/global-setup.ts`) copies two golden stores
for the specs that open a run of voxstrata. A live run in a server is tested against the replay
server (`scripts/replay-serve.ts`), which serves the golden stores as `voxstrata serve` would.

## The site

These pages are built with [Zensical](https://zensical.org/) from `docs/` and `zensical.toml` into
the gitignored `site/`. The showcase pages (`docs/showcase/`) need the viewer's build and their
stores beside them, which `scripts/bundle.sh <site dir> <page> [<name>=<result.zarr> ...]` puts
there after the site is built:

```bash
uvx --from zensical==0.1.3 zensical build --clean --strict
uvx --from zensical==0.1.3 zensical serve      # a preview on http://localhost:8000
npm ci
scripts/bundle.sh site lobule                  # the live lobule demo
scripts/bundle.sh site hcc                     # the HCC demo
scripts/bundle.sh site app example=/tmp/example/result.zarr
node scripts/serve.ts site 8000                # http://127.0.0.1:8000/showcase/lobule/
```

The pages app, app3d and vessels take one `result/4` store, `example=<result.zarr>`; the page voxel
takes `result/5` stores, `example=<result.zarr>` and any further `<name>=<result.zarr>`; the live
pages lobule and hcc take none ([Building it locally](index.md#building-it-locally)).

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`, its jobs side by
side on Node 24:

- `check`: `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, then actionlint on the
  workflows (with ShellCheck on the scripts of their steps) and ShellCheck on the repository's shell
  scripts, pinned as below;
- `e2e (1/6)` to `e2e (6/6)`: the end-to-end tests in headless Chromium with WebGPU on SwiftShader,
  each runner every sixth test (`--shard` with `--fully-parallel`), all but the live pages. Among
  them `e2e/serve.spec.ts` on the replay server (no binary of voxstrata) and
  `e2e/object-storage.spec.ts` on s3rver, which the spec starts itself (no service container);
  `VOXSTRATA_VIEWER_SERVE_URL` and `VOXSTRATA_VIEWER_SERVE_TOKEN` point `e2e/serve.spec.ts` at a
  real `voxstrata serve` of the golden stores instead, as the simulator's job `canary` runs it on
  the server of each of its changes (the tests that need the replay server's controls skip);
- `live`: the live pages (`e2e/live.spec.ts`, `e2e/hcc-live.spec.ts`, `e2e/info-live.spec.ts`),
  bundled with the browser build of the pinned `@voxstrata/wasm`.

A failed end-to-end job uploads its `test-results/` (the pictures and contexts of the failed tests)
as an artifact kept 7 days. The Playwright browsers come from the repository's cache under the
version of `@playwright/test` in the lock (`.github/actions/playwright`), saved by runs on `main`
only; npm's cache is that of `actions/setup-node`. A newer push to a pull request cancels its
running run. The same workflow lint runs locally:

```bash
uvx --from actionlint-py==1.7.12.25 --with shellcheck-py==0.11.0.1 actionlint
uvx --from shellcheck-py==0.11.0.1 shellcheck $(git ls-files '*.sh')
```

`.github/workflows/docs.yml` builds this site on pull requests and on `main`: `zensical build
--strict`, the showcase's stores of `showcase.lock.json` fetched and checked (`node
scripts/showcase.mjs "$RUNNER_TEMP/showcase"`), `scripts/bundle.sh` for each page of the showcase,
then `e2e/site.spec.ts` on those stores (`VOXSTRATA_VIEWER_SITE_<PAGE>_STORE`, below) and the
site's size (at most 1 GB, the bound of GitHub Pages).
The fetched stores are cached under the hash of `showcase.lock.json` and `scripts/showcase.mjs`,
saved by runs on `main`, so that a pull request which leaves the pins alone fetches nothing. The
site's tests build bundles of their own from the same inputs (`e2e/live-site.ts`), not `site/`.
Only a push to `main` deploys it to GitHub Pages (the source "GitHub Actions" of the repository's
Pages settings), after all of that passed.

CI does not run the timing gates (`npm run e2e:perf`, the project `perf`): they need the machine's
GPU and, for the largest of them, stores which no release carries (`VOXSTRATA_PERF_LOBULES7`,
`e2e/perf-store.ts`), and the cube trees of `e2e/geometry.perf.ts` from a folder of their sets
`cube-quad-<n>/geometry.zarr` which `VOXSTRATA_PERF_CUBE_TREES` names. They run locally, on a
machine with a GPU, before a change of the renderer is merged; a gate whose store is not named is
skipped, saying so. Until the stores of the FEM gates are published and a machine with a GPU runs
them for this repository, a change is checked without them (lint, type check, unit and end-to-end
tests), and its pull request says that the gates were not run.

## Releases

The viewer has one version, `version` of `package.json`, which `package-lock.json` holds too. A
release is the tag `vX.Y.Z` of that version, a prerelease `vX.Y.Z-rc.N`. The viewer releases on its
own schedule; its pins of `@voxstrata/contract` and `@voxstrata/wasm` say which simulator it reads.

- `node scripts/release/versions.mjs check <tag>` exits 0 if the tag is `v` plus the version of
  `package.json` and of both places of the lock (`version` and `packages[""].version`), otherwise
  1, naming each which disagrees; `versions.mjs version` prints the version, `versions.mjs valid
  <version>` says whether it is `X.Y.Z` or `X.Y.Z-rc.N`.
- `scripts/release/cut.sh <version>` cuts a release locally, on a clean `main` equal to
  `origin/main` (it refuses anything else with exit 2, changing nothing): the version
  (`npm version <version> --no-git-tag-version`, which writes `package.json` and the lock and
  installs nothing), the commit `release: v<version>` and the annotated tag `v<version>`. It never
  pushes; it prints `git push origin main v<version>`, and pushing the tag starts the release
  workflow. A failure after its checks, a Ctrl-C or a SIGTERM resets `main` to where it was and
  deletes the tag (exit 1, 130 or 143).

The release workflow, `.github/workflows/release.yml`, runs on the tag:

1. `version`: `versions.mjs check` of the tag;
2. `bundle`: the live lobule demo, `scripts/bundle.sh <site> lobule` (the page, the viewer's build,
   the browser build of the pinned `@voxstrata/wasm` with its own license as `LICENSE-voxstrata`,
   its third-party notice and Mmg's license texts), packed by
   `node scripts/release/pack.mjs <page dir> <version> <out dir>` as
   `voxstrata-lobule-v<version>.tar.gz` with its `.sha256`: every entry under `voxstrata/`, the
   viewer's `LICENSE`, and `voxstrata/versions.json`, `{ "voxstrata-viewer": <version>,
   "voxstrata": <the pinned @voxstrata/wasm> }`. Its `index.html` is a page of its own, which looks
   as the site's lobule page: what the site's page loads from above its folder comes along
   (`SITE_FILES`: `../page.js` and `../page.css` as `page.js` and `page.css`, the viewer's icons of
   `../../assets/brand/voxstrata-viewer` with those its web manifest names in `brand/`), the
   archive's `index.html` links those, and its link "about this demo" is the address of the page on
   the site. The archive is deterministic (entries sorted, times and owners 0); `pack.mjs` refuses
   a version other than `package.json`'s, an installed `@voxstrata/wasm` other than the pinned one,
   a page (or its site) without one of the files another project asks for by name (`PAGE_FILES`),
   and a relative link of the archive's HTML, CSS or web manifest to a file it lacks. The job lists
   the archive's first 40 entries and its `versions.json`;
3. `release`: the archive and its `.sha256` on the GitHub release of the tag, a prerelease for
   `-rc.N`, with release notes GitHub generates.

Nothing goes to npm: `@voxstrata/viewer` is private. A run by hand (Actions, release, "Run
workflow" on `main`) is a dry run of `package.json`'s version: `version` and `bundle` run, the
release is skipped.

**The first release.** `package.json` holds `0.1.0`, which `cut.sh` refuses (the files hold it
already), so the first cut is the prerelease `scripts/release/cut.sh 0.1.0-rc.1`, then `0.1.0`
once it has been looked at. For a new repository the order is: create the repository on GitHub,
enable GitHub Pages with the source "GitHub Actions" (Settings, Pages; this also creates the
environment `github-pages`), then push `main`, and only then the first tag. Check that the
environment `github-pages` lets `main` deploy (Settings, Environments, its deployment branches). If
the job `deploy` of the very first run of `docs.yml` still fails while Pages finishes its setup,
re-run the failed job.

## Dependabot

`.github/dependabot.yml` keeps the dependencies current, with one entry for npm, looked at every
day:

- `@voxstrata/contract` and `@voxstrata/wasm` in one pull request of the group `voxstrata`, as
  soon as they are published: they are excluded from the cooldown. Dependabot offers a prerelease
  to a pin which is one, so the pins follow the simulator's `-rc.N`. Such a pull request is merged
  when it is green: its CI runs the readers against the new golden stores and the live pages on
  the new browser build.
- every other npm dependency in one pull request of the group `dependencies`, a version only once
  it is 7 days old (`cooldown: default-days: 7`), so that a version withdrawn soon after its
  publication never reaches a pull request. A new major of TypeScript is left out until
  `typescript-eslint` and `vue-tsc` accept it as a peer, since `npm ci` refuses the group's pull
  request otherwise.

The actions are looked at once a week, in one pull request: those of the workflows and those of
the composite actions in `.github/actions/*` (the third-party ones pinned by commit SHA with their
version in a comment, which Dependabot updates together).

## The viewer

The viewer is a package with the tooling of sbmlsim-web (Vue 3.5,
Vite 8, TypeScript 5.9, vue-tsc, vitest, Playwright, eslint with typescript-eslint and
eslint-plugin-vue, prettier; the exact versions in its lock). It reads `result/4` stores
([Contracts](https://matthiaskoenig.github.io/voxstrata/contracts/#result4)) over HTTP with
`zarrita`: `openZarrResult(url)` in `src/source/zarr.ts` gives a `ResultSource`
(`src/source/types.ts`) with the root attributes, the mesh (its dimension, vertices, cells, the tags
of the cells and those of the facets), the times and the cell ids, and reads one output time of one
field or cell value as its one chunk, and its extent (`extent(layer, t)`, the smallest and the
largest value) as another. `scripts/fixture-result.ts` writes the synthetic stores of the tests,
`writeFixtureResult` a 2D one and `fixtureBox3d` the tetrahedra of a box (a cube, a slab, a block of
any side, turned, with a cavity). A store still being written opens with the times written so far,
and `refresh()` reads its root attributes again.

`createRenderer(canvas)` in `src/gpu/renderer.ts` draws a mesh with WebGPU (only: without it,
it rejects with a message naming the browsers which have it): the fine triangles coloured by
nodal values (P1, linear within each triangle, the colour looked up per pixel) or by one value
per triangle (cell values, flat, through `geometry.ts` `perTriangle`), through a 256-entry
colormap (`colormap.ts`: viridis, cividis, magma, a diverging map and grey) with its entries at
the texel centres; then the mesh edges and the outlines of tags, all 4x multisampled. The vertices
go to the GPU relative to the scene's centre in f32, and the view (`view.ts`: fit, zoom about a
point, pan, um to CSS px and back) carries the offset, so that a scene in a slide's frame (about
3e4 um) keeps its precision zoomed in to single triangles. The canvas's backing store follows its
size in device pixels. The renderer keeps what it draws on the CPU, and a lost device is acquired
again and everything drawn again without a reload.

Under a result of a slide scene, the renderer draws the slide pyramid first
([Viewer](index.md#slides)). `openSlide(url)` in `src/source/slide.ts` reads OME-Zarr 0.4 (Zarr
v2, the bioformats2raw layout) and 0.5 (Zarr v3) with zarrita, places the levels in the slide
frame (coarser levels by the pyramid's geometry) and reads a tile as its chunks.
`src/gpu/slide-pass.ts` plans each frame (the visible tiles of the level of the view, coarser or
finer loaded tiles standing in for missing ones) and keeps the tiles as textures with an apron of
their neighbours' edges in a cache bounded by bytes (`lru.ts`); `slide-loader.ts` loads the tiles
the view wants, six at a time, nearest the centre first, and cancels those it leaves. The slide's
quads go to the GPU relative to the view's centre, and the view moves the origin of the mesh's
vertices to its centre when it is zoomed in far from it (`View.recentre`), so that slide and mesh
stay within a small fraction of a device pixel of each other also at the corners of a slide.

The tests serve their stores from a static HTTP server of Node's `http` (`scripts/serve.ts`), so
that the source reads them as the viewer does. `scripts/fixture-result.ts` writes a small
synthetic store with zarrita, following the contract: the mesh and times are read back bitwise,
one output time of one field is exactly one request, and a store with 2 of 4 times written
refuses the later ones until a refresh finds them. `zarr_source_matches_the_golden_store` compares
every array of the source on the golden store `fem-2d-lobule` (the default lobule with the SPT
model, 3 outputs) bitwise with the store read by zarrita from the file system.

The end-to-end tests (`e2e/`, Playwright) drive the renderer on a page of the Vite dev server
(`e2e/harness/render.html`) in headless Chromium with WebGPU on SwiftShader, Chromium's CPU
implementation of Vulkan. It takes the flags `--enable-unsafe-webgpu
--use-webgpu-adapter=swiftshader --use-angle=swiftshader --enable-features=Vulkan
--use-vulkan=swiftshader` (`playwright.config.ts`). Without the last three, the first frame
presented to a canvas ends the GPU instance. A machine with a GPU needs only
`--use-angle=swiftshader` and `--enable-features=Vulkan`; one without a GPU, such as a CI runner,
needs `--use-vulkan=swiftshader` too. The dev server listens on port 5181, or on the one
`VOXSTRATA_VIEWER_PORT` names: worktrees that run their tests at the same time each set a port of
their own (a taken port fails the run, it never tests another worktree's pages). Started by the
tests (`VOXSTRATA_VIEWER_E2E=1`), the dev server sends no update of a changed file, so an edit of
the tree while they run does not reload a page under test, and its dependency optimizer scans every
page it serves at its start (`optimizeDeps.entries` of `vite.config.ts`). The tests compare
the pixels of screenshots with the colormap: a linear field at device-pixel ratios 1 and 2 and
with a range narrower than its values, flat cell values, edges and tags (also across a change of
store), a lost device (restored, or not), `destroy()`, a change of the device-pixel ratio, and a
store of `voxstrata run` (the golden `fem-2d-lobule`). The perfusion's tests (`e2e/flow2d.spec.ts`,
on `e2e/harness/flow2d.html`) hold the pressure lines and flow arrows of the 2D view
(`src/gpu/flow2d-overlay.ts`, their geometry by `flow2d.ts` on a worker, `flow2d.worker.ts`) to the
CPU's geometry: a linear pressure drawn as straight lines evenly spaced where its levels are, a
uniform velocity as parallel equal arrows along it, none for a velocity of zero, the arrows thinned
as the view zooms out, the lines and arrows of a slice at the CPU's, and nothing moved with them
off. The slide tests (`e2e/slide.spec.ts`) use synthetic pyramids of `scripts/fixture-slide.ts` in
both layouts: marks at known micrometres under mesh vertices at the corners of a slide-sized scene,
at every level, within 0.15 device px; the pixels across tile borders equal to the source pixels,
their means, and the apron's share; the requests of only the visible tiles; brightness, contrast and
opacity; and the slide's controls and refusals in the app. They keep screenshots on a neutral
background in `test-results/` for a look by eye. `e2e/site.spec.ts` bundles the viewer's page of the
site (`scripts/bundle.sh`, below) with a synthetic store as its example and serves it as
GitHub Pages would: the page opens its example, the store and the slide of `?result=` and `?slide=`
(the slide's tiles drawn), takes the colour scheme of its own site's palette of the documentation
(not another project site's of the origin), inside the element's shadow root too, fills the page
below its header, and holds at 390 px without horizontal scroll. There are no console errors in any
of them.

The viewer's page of the site (`docs/showcase/app/index.html`, `<voxstrata-viewer
result="example/result.zarr">`) gets the viewer's build in `viewer/` and its example beside it
from `scripts/bundle.sh <site dir> app example=<result.zarr>`, on the store of the simulator's
`testdata/studies/lobules/viewer_example.study.json`, into `site/showcase/app`
([Viewer](index.md#building-it-locally)). The page of the 3D example
(`docs/showcase/app3d/index.html`) gets them from
`scripts/bundle.sh <site dir> app3d example=<result.zarr>`, on the store of
`testdata/studies/lobules3d/viewer_example.study.json`. Both load their colour scheme (the
documentation's palette, else the system's) and their styles from the
folder above them, `docs/showcase/page.js` and `docs/showcase/page.css`, which the site's build
and `bundle.sh` put there. `the 3D example opens in the 3D view` checks that the page of the 3D
example opens its store in the 3D view cut at mid-height, the 2D slice one click away and kept by a
reload, and `site_3d_example_opens` that `?view=2d` opens it on the slice at mid-height. The site's
tests (`e2e/site.spec.ts`) run each page on a golden store of the pinned `@voxstrata/contract`
(`fem-2d-lobule`, `fem-3d-lobule`, `fem-vessels`, `voxel-vessels`, and `geometry-cube-quad` as
three sets of the cube trees), or on the stores of the showcase: `showcase.lock.json` pins each
page's store among the release assets of voxstrata (its URL, sha256 and format), `node
scripts/showcase.mjs <dir>` fetches them into `<dir>/<page>/<name>/result.zarr` (`geometry.zarr`
of a geometry store), and `VOXSTRATA_VIEWER_SITE_<PAGE>_STORE` names the store of each page by
its name in the lock (`VOXSTRATA_VIEWER_SITE_APP_STORE`, `VOXSTRATA_VIEWER_SITE_APP3D_STORE`,
`VOXSTRATA_VIEWER_SITE_VESSELS_STORE`, `VOXSTRATA_VIEWER_SITE_VOXEL_STORE`, each a `result.zarr`;
`VOXSTRATA_VIEWER_SITE_TREES_STORE` the folder of the trees' sets, `<name>/geometry.zarr` each).

The 3D view (`src/gpu3d/`, [Viewer](index.md#the-3d-view)) draws with its own renderer,
`createRenderer3d` of `renderer3d.ts`, on the device and the frame loop the 2D renderer shares:
the boundary surface of the tetrahedra (`boundary.ts`, on a worker) lit, cut by the plane of the
GPU's slice (`src/slice/gpu-slice.ts`, shared with the 2D view), whose cut face it colours as the
2D renderer colours a slice, its edges and the walls' tints and outlines (`lines3d.ts`), and the
picks of points (a pass of one texel per pick). The iso mode extracts the iso-surfaces on the GPU
(`iso-pass.ts`, marching tetrahedra over the slicer's tetrahedra, against the CPU's `iso.ts` in
`e2e/iso.spec.ts`), cell values averaged to the vertices first (`average-pass.ts`, by the table of
`average.ts` made on a worker once per mesh; frames are drawn without the iso-surfaces until it
is there; the same dispatch finds the span of the averages, read back when a panel's levels draw
nothing, for the note which says why), and draws them (`iso-draw.ts`) under the boundary drawn
as a see-through shell. Its vertex buffer grows with the triangles asked for and shrinks again
after a few extractions far below it; a buffer or face table the device has not the memory for
is not grown (the extraction told incomplete, or its faces drawn twice), and an extraction which
fails is a notice, not an error of the viewer. The volume mode resamples the nodal values (cell
values averaged first) into an r32float 3D texture over the mesh's box (`volume-pass.ts`, against
the CPU's `resample.ts` in `e2e/volume.spec.ts`), on a grid of voxels shared by the panels of the
mesh in the mode (`shared-volume.ts`; `gridFor`: 64 voxels per tetrahedron, at least 2^23, for
their number within 256 MiB), and ray marches it per pixel (`volume-draw.ts`,
`shaders/volume.wgsl`: trilinear by `textureLoad`, missing voxels left out, front to back, the
clip's kept side only, its density per mean chord of the mesh's box; at half the resolution while
the view moves), outlined by the boundary's feature edges
(`boundary.ts` `featuresOf`) depth-tested against the boundary and the cut face drawn into the
depth buffer alone (the cut face at the nearest depth: nothing of the kept body is in front of
it).
The camera is an orbit (`orbit.ts`), which the panels share (`src/ui/orbit-link.ts`).
`e2e/render3d.spec.ts` drives the renderer on its harness page against the 2D renderer's slice
and the colormap; `e2e/shell3d.spec.ts` the 3D view in the app (the switch, the camera and its
URL, the clip, pins, the layout at 1280 and 390 px, and a block of 1e5 um: its cut face the field
of the plane, a pick on the plane, and the walls of a cavity under its top face hidden at the
overview). The local gates `e2e/view3d.perf.ts` (the project `perf`, on the machine's GPU,
`e2e/gpu-browser.ts`) hold a frame of a turn of the seven lobules (451,779 tetrahedra) under 16
ms, the median of 60, timed from the start of its work to the GPU having done it
(`renderer3dStats().frameMs`), on a store of
`testdata/studies/lobules3d/perfusion.study.json` of voxstrata which `VOXSTRATA_PERF_LOBULES7` names
(no release carries it, `e2e/perf-store.ts`; without it the gate is skipped, saying so),
a move of the clip on 10^6 tetrahedra under 100 ms, in the iso mode on 10^6 tetrahedra a change
of a level and a new time (its values loaded before) under 200 ms each, and in the volume mode on
10^6 tetrahedra a new time under 500 ms at opacity 100 % and 5 % (its values resampled and its
cloud drawn) and a frame of a turn at 5 % under 33 ms, at 2e6 tetrahedra too; they print a turn in
the volume mode of the seven lobules, and all of them at 2e6 tetrahedra.

### Live mode

`<voxstrata-viewer live="<url>">` is the viewer of a run in the browser: the page of the
[lobule demo](showcase/lobule-demo.md) (`docs/showcase/lobule/index.html`, `live="./"`).
`src/live/run.ts` fetches and compiles the modules of the bundle at that URL once, keeps the
simulation worker (`docs/showcase/lobule/worker.mjs`) across runs with its kernel pool, and stops a
run by terminating it; `src/live/isolation.ts` makes the page cross-origin isolated with the service
worker `coi.js` (one reload, guarded in `sessionStorage`). A run in the browser writes the same
store as `voxstrata run`, into memory: the worker writes the run's result/4 store with
`src/live/result4-writer.ts` (built as `dist/voxstrata-live-store.js`, which it imports from the
viewer beside the page) into an `Outbox`, and after the mesh, each output time and the end posts
the files it wrote as a `chunks` message, their buffers moved to the page, then a `written`
message with the output times written and the run's state. The page puts the files into a
`MemoryStore` (`src/source/memory-store.ts`), which `createLiveSource` in `src/source/live.ts`
opens with `openZarrResult` as any result/4 store (`kind: 'live'`): its `updates` are the
worker's `written` messages (`failed` for an error it posts, `stopped` for a stop), each read
from the store, and the time bar covers the output times computed so far (on the newest until the
user scrubs back). It shows the run information once the run is complete. Every output time
stays in memory, at most 1 GB of them (`LIVE_MAX_BYTES`): a run which would keep more is refused
at its mesh. The HCC page's worker (`src/live/hcc.worker.ts`) writes its result/5 store the same
way (`src/live/hcc-store.ts` on `src/live/voxel-writer.ts`: chunks of 64^3 voxels, a grid of at
most 64 a side one chunk of its own size, no chunk of NaN alone), which a voxel source reads; its
bricks are decoded on the page's thread, from the store's own bytes, not by the decode pool's
workers, which cannot see the page's memory (a chunk in memory is uncompressed, so decoding it is
one copy into the brick). The panel
(`src/ui/LivePanel.vue`) holds the scene (the 2D lobule of its parameters, or a 3D slab of
`src/live/study.ts`: `?scene=slab3d`, 75 µm high, and `?scene=slab3d150`, 150 µm, the scenes
`live/slab_h75.scene.json` and `live/slab.scene.json` of `@voxstrata/wasm`; the study
`live/demo.study.json` of the same package, which the memory tests of the browser build run
too), the parameters, Run and Stop, the mode, the
timing and the totals (the amounts in mol with an SI prefix, `formatAmount` of `src/ui/format.ts`,
per µm in 2D; the inflow in µm²/s in 2D, µm³/s in 3D), whose terms it shows
before the first frame (`PENDING_TOTALS`), so that it keeps its size. A 3D run opens on its slice
(`?slice=`), as a stored 3D result does.

`npm run build` builds the viewer as `dist/voxstrata-viewer.js` (and its chunks), which
`scripts/bundle.sh <site dir> lobule` places in `viewer/` beside the page and the browser build in
`<site dir>/showcase/lobule/`, and the colour scheme and styles the page shares with the viewer's
pages (`docs/showcase/page.js`, `docs/showcase/page.css`) in `<site dir>/showcase/`, as on the
documentation's site. The browser build is that of the `@voxstrata/wasm` the viewer pins, from
`node_modules`; the simulator's CI job `wasm (live)` puts the package of its own build there first:

```bash
npm ci
scripts/bundle.sh target/site lobule
node scripts/serve.ts target/site 8000   # http://127.0.0.1:8000/showcase/lobule/
```

`e2e/live.spec.ts` bundles the site once for its tests (`e2e/live-site.ts`; skipped without the
package `@voxstrata/wasm` in `node_modules`; `bundle.sh` runs its build in a process group of its
own, so a time limit ends the build with it), serves it without isolation headers, as GitHub Pages,
and runs it in headless Chromium with `?workers=2` for the CPU rules: 5 min on the kernel pool after
at most one reload, the time bar over all 6 frames, the page's L2 norm of S and sum of squares of S
bitwise those of the same run in Node, the totals in the shell's number format, more than 50 colours
on the canvas for S and 20 for `protein`, and the probe at a vertex and in a cell equal to the
values of the Node run; a Stop which ends the simulation worker with its kernel workers, the frames
computed kept, the slider following the newest frame until scrubbed back, and a new run after it; an
error of voxstrata with its message, then a run on the same worker; `?coi=0` and blocked service
workers on one core without a reload, bitwise as Node; a service worker whose install fails, which
settles at once and is not tried again on the next load; kernel workers which do not start and
kernel workers which refuse the attach, both on one core with the reason shown, bitwise as Node and
not tried again; a Stop while voxstrata loads; and the page at 390 px without horizontal scroll and
at 1280 px, with nothing of the panel (its totals too, from before the run through its loading, held
there) nor the header's count, the time bar or the legend moving while the frames come in.
`live_slab_first_frame` opens `?scene=slab3d`: the slab's fixed parameters shown and disabled, its
first frame drawn in the 3D view, cut at mid-height (the time from Run to it recorded, not gated on
SwiftShader), the status naming its tetrahedra, the 150 um slab chosen with its height, mesh and
memory in the hint and its scene in the address, and back to the 2D lobule with its inputs as they
were. `3D follows a growing run` turns the slab's view while it runs: the next frame is drawn in
that view, its camera and its address unchanged, and the 2D slice is one click away. The local gates
`e2e/live-slab.perf.ts` (the project `perf`, not in CI) take that first frame within 60 s on the
machine's GPU, and run the 150 um slab to its end in Chromium and in Playwright's Firefox
(`npx playwright install firefox`; without it that run is skipped): its wasm memory past 2 GiB and
within 4 GiB, its last frame in the 3D view (in Firefox without WebGPU, as on Linux, the viewer's
note instead), its wall time and peak printed and a screenshot kept; `VOXSTRATA_PERF_TALL_MINUTES`
(default 2) sets its minutes. There are no console errors.
