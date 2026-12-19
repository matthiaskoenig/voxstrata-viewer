# The cube trees in the viewer, measured

Status: 2026-12-19, branch `feat/geometry-trees` (task 6 of
`docs/superpowers/plans/2026-12-18-cube-trees-viewer.md`, measured again in its task 7 on the
released stores). The viewer opens the cube trees, the `geometry/1` stores of voxstrata's examples,
in the geometry view: the trees as tubes or lines, their terminals as dots, the hull. This measures
the two largest sets on the integrated GPU of the workstation, how long they take to open and how
fast they turn, and sets the segment budget above which the trees start as lines.

Verdict:

- **The 100000 set (800,004 segments, 400,004 terminals) turns at 13.4 ms a frame in lines**, its
  start style, about 75 frames per second, well within the 33 ms of the target (30 frames per
  second). The 10000 set (80,004 segments) turns at 6.0 ms in lines.
- **Tubes cost far more than lines.** The GPU's own cost of a frame of tubes (paced, below) is
  11 ms at 8,004 segments, 26 ms at 80,004 and 128 ms at 800,004: the tubes are traced per pixel
  in boxes which overlap many times where the trees fill the cube. Turned a step per animation
  frame, a frame of more than about 17 ms waits behind those before it, so that the 10000 set's
  tubes take 231 ms a frame and the 100000 set's 3.3 s.
- **The segment budget is 50,000** (`SEGMENT_BUDGET`, `?segments=`): the most segments whose tubes
  turn within 33 ms is 60,003 turned a step per animation frame (80,004 paced), rounded down to a
  multiple of 50,000. The sets up to 1000 (8,004 segments) start as tubes, the 10000 and 100000
  sets as lines, the tubes offered with a note.
- **The open of the 100000 set takes 1.1 s in lines** (2.1 s in tubes): about 0.4 s the store's
  909 reads of 63 MB from a local server with their decoding, 0.12 s the trees made of the arrays,
  and 0.45 s the first frame, of which about 0.36 s the tubes which end at each terminal
  (`terminalTubes`), which the lines do not need. In tubes the first frame takes 1.5 s, most of it
  the tubes' geometry (`tubeSet`, keyed by text per segment). The fetches are not what dominates on
  a local server; the buffers of the first frame are. Through `voxstrata serve` the set opens as
  fast: 1.1 s to drawn, its fetches within 0.4 s ([Through voxstrata
  serve](#through-voxstrata-serve)).

## Setup

- **Machine:** Intel Alder Lake-S, 20 CPUs, 62 GB, Ubuntu (Linux 7.0); the 1-minute load 1 to 2
  of 20 CPUs while measuring (`e2e/machine.ts` waits up to 210 s for a quiet machine), the GPU's
  other users 0 % while each turn was measured (`e2e/gpu-share.ts`).
- **Hardware WebGPU:** Chromium of Playwright 1.66.0, headless, the flags of
  `e2e/gpu-browser.ts` (`--enable-unsafe-webgpu` `--enable-features=Vulkan` `--use-angle=vulkan`
  `--ignore-gpu-blocklist`); adapter `intel gen-12lp`: the Intel UHD Graphics 770 (ADL-S GT1),
  the weakest GPU a viewer is likely to meet.
- **Page:** the app's page (`/?result=<store>&vstyle=<style>`) of the Vite dev server, 1280 x 800
  CSS px at device-pixel ratio 1, the terminals by tree and the hull shown, the default view (the
  hull framed); the store served over HTTP by `scripts/serve.ts` on the same machine.
- **Data:** the sets the showcase pins, of `scripts/examples/cube_trees.sh` of voxstrata
  0.3.0-rc.1 at 8db7f98 (the prerelease `example-cube-trees-8db7f98`, fetched by `node
  scripts/showcase.mjs <dir>`), in the folder `VOXSTRATA_PERF_CUBE_TREES` names
  (`<dir>/trees`, `cube-quad-<n>/geometry.zarr`): cube-quad-100000 of 4 trees, 800,004 segments,
  400,004 terminals, 96 MB on disk (its root `zarr.json` 131,608 B, the terminals' labels an array
  of codes each); cube-quad-10000 of 80,004 segments, 11 MB; cube-quad-1000 of 8,004 segments.
- **Viewer:** this branch at 46be0af (the terminals' dots polygons of 12 sides).
- **Measured** (`e2e/geometry.perf.ts`, `npm run e2e:perf -- e2e/geometry.perf.ts`): the open,
  ms from the page's navigation to the GPU having done the first frame, and of it the page's own
  start (to the store's first request), the fetches (from the first request to the last response,
  the arrays decoded as they come), the trees made of the arrays (from the last response to the
  first frame's start) and the first frame (its buffers put on the device, then drawn). A turn by
  the arrow key, 60 frames after 10 which warm it up, each timed from the start of its work to the
  GPU having done it (`geometryStats`), the median: **turn**, a step per animation frame (as the
  other timing gates); **paced**, a step once the GPU has done the frame before (the frame's own
  cost). The gate: the 100000 set in its start style, the turn at most 33 ms.

## Results

| set | segments | style | open | page | fetch (reads, MB) | trees | first frame (buffers) | **turn** | turn p95 | paced |
|---|---|---|---|---|---|---|---|---|---|---|
| 10000 | 80,004 | lines | 791 | 583 | 99 (109, 6.3) | 46 | 64 (42) | **6.0** | 6.6 | 6.2 |
| 10000 | 80,004 | tubes | 464 | 111 | 83 (109, 6.3) | 47 | 224 (147) | **231** | 419 | 26.2 |
| 100000 | 800,004 | lines | 1064 | 103 | 388 (909, 62.6) | 124 | 450 (389) | **13.4** | 14.0 | 13.9 |
| 100000 | 800,004 | tubes | 2123 | 87 | 400 (909, 62.6) | 116 | 1520 (1331) | **3285** | 6224 | 128 |

Times in ms. The first open's page (583 ms) is the dev server's first answer of the viewer's
modules; the next pages start in about 100 ms. The first measurement (task 6: the stores of
voxstrata at 51d00f5, whose root `zarr.json` of the 100000 set was 6.9 MB as it listed the 400,004
terminals' labels; the dots square) turned the lines at 9.4 ms (100000) and 3.9 ms (10000), the
tubes alike (paced 127 and 25.2 ms), and opened the 100000 set in 1.2 s in lines, 2.7 s in tubes,
from 797 reads of 69 MB. The dots as polygons of 12 sides cost the 100000 set's lines about 3 ms
a frame (9.7 and 12.8 ms, square and 12 sides, under the same load).

The tubes of fewer segments, for the budget (the other trees hidden: each tube of theirs a point,
no fragments, but its vertices):

| set | trees shown | segments shown | **turn** | turn p95 | paced |
|---|---|---|---|---|---|
| 1000 | all | 8,004 | **10.3** | 12.2 | 11.0 |
| 10000 | A, B | 40,002 | **12.4** | 13.2 | 12.8 |
| 10000 | A, B, P | 60,003 | **17.6** | 20.0 | 18.3 |
| 10000 | all | 80,004 | **231** | 419 | 26.2 |
| 100000 | A | 200,001 | **1411** | 2662 | 65.4 |

Reading the numbers:

- **The lines are cheap:** 13.4 ms for 800,004 segments, 6.0 ms for 80,004, the 400,004 and
  40,004 dots of the terminals included. The lines' pass draws each segment as a line of one pixel
  in its colour, with no work per pixel beyond that.
- **A frame of tubes costs the GPU about 0.15 to 0.3 us per segment** from 80,000 segments on
  (paced; 11 ms at 8,004, most of it the frame's own): each tube is a box
  rasterised and a ray traced per pixel (per sample on its outline) with the depth written, so the
  depth test cannot drop the pixels of the tubes behind others before they are traced; in the
  overview of the cube every pixel lies under many boxes.
- **Turned a step per animation frame, a frame of tubes longer than the animation frame waits
  behind those before it:** the frame loop draws on each animation frame without waiting for the
  GPU to finish the frame before, so above about 17 ms the frames queue (80,004 segments: 25 ms of
  the GPU's, 231 ms from the start of the frame's work). This is the cliff between 60,003 and
  80,004 segments. On the screen it is a picture which lags behind the pointer; the frame rate
  is the paced one.
- **The open is dominated by the first frame's buffers**, not by the fetches: in lines 0.39 of
  its 1.06 s (the tubes at each terminal, about 0.36 s, made for the dots over the tubes though the
  lines do not draw tubes; the lines' own buffers about 0.06 s), in tubes 1.3 of its 2.1 s (the
  tubes' geometry: the widest segment continuing from each node, found by a key of text per
  segment). The fetches, about 0.4 s for 63 MB in 909 reads from a local server, include the
  decoding of the arrays (zstd); a remote server adds its transfer time. The root `zarr.json` is
  131,608 B, the terminals' labels an array of codes per tree read with the other arrays (the stores
  measured first listed them in the root, 6.9 MB, 15 ms to parse).

## The budget

`SEGMENT_BUDGET` in `src/ui/geometry-view.ts` is **50,000**: the largest segment count whose tubes
turn within 33 ms is 60,003 turned a step per animation frame (80,004 paced, 200,001 not), and
both round down to 50,000. The budget is conservative: its points were measured with the other
trees hidden (their tubes drawn as points, without fragments), and nothing was measured between
60,003 and 80,004 segments, where the cliff lies. A geometry of more segments starts as lines, its
tubes offered with the note that they may be slow; `?segments=` sets another budget. The plan's
first guess was 200,000, which the tubes of the 100000 set's one tree (200,001 segments, 65 ms
paced) miss.

## Through voxstrata serve

The 100000 set from `voxstrata serve` (voxstrata at 1cbefa7, its stores in the format of the
release, the root `zarr.json` 131,603 B) rather than the static test server, at
`http://127.0.0.1:8799/stores/cube-quad-100000/geometry.zarr`: the app's page of a Vite dev server
of this branch at 0809654 (`/?result=<that URL>`), Chromium of Playwright on the integrated GPU
(the flags of `e2e/gpu-browser.ts`), a fresh browser context each run, 1280 x 800 CSS px, the
1-minute load 1 of 20 CPUs. Five runs: from the page's navigation to the view's first picture (its
`data-drawn` set, nothing busy) 1.08 to 1.21 s; the 909 requests, from the first's start to the
last's end (Playwright's request timing, the workers' reads included), 0.39 to 0.43 s. Before
voxstrata cached the root (a read of one chunk 66 ms before, 0.43 ms after) and set `TCP_NODELAY`
on the connections it accepts, the same open took 5.6 to 5.9 s, 4.7 to 4.8 s of it the fetches;
the open through `voxstrata serve` is now that of the static server.

## Follow-ups

- **The frame loop queues frames** which take the GPU longer than an animation frame: a turn of
  the 10000 set's tubes lags behind the pointer by about 200 ms, the 100000 set's by seconds. A
  frame drawn only once the GPU has done the one before (at most one in flight) would keep the
  picture with the pointer at the GPU's own rate.
- **The budget is measured at a device-pixel ratio of 1 only:** the tubes are traced per pixel,
  and every number here was measured at a ratio of 1 (1280 x 800 CSS px). At a ratio of 2 (most
  laptops, the typical home of an integrated GPU) a frame has four times the pixels, so the 50,000
  segments are not established there; measure at a ratio of 2, and consider a budget scaled by the
  ratio squared.
- **The tubes of many segments** need a level of detail (thin tubes far away drawn as lines, or a
  depth pass before the tracing) to turn within 33 ms above about 80,000 segments.
- **The terminals' tubes are found in lines too** (`terminalTubes`, about 0.36 s of the 100000 set's
  open), which only the tubes need.
- **The tubes' geometry is keyed by text per segment** (`tubesOf` in `tubes.ts`): most of the 1.3 s
  of the 100000 set's tubes' buffers; numeric keys (the node's index) would make it a fraction.
- Known from the reviews: switching the tubes between by tree and by a quantity rebuilds all their
  buffers (about 0.5 s at 800,004 segments); the lines' pass is made again in O(n) on a change of
  colour or trees and keeps 32 B of colour per segment; once both styles were drawn the GPU keeps
  both (about 93 MB for the 100000 set).
