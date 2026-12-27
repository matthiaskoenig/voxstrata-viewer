# voxstrata-viewer

[![ci](https://github.com/matthiaskoenig/voxstrata-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/matthiaskoenig/voxstrata-viewer/actions/workflows/ci.yml)
[![docs](https://github.com/matthiaskoenig/voxstrata-viewer/actions/workflows/docs.yml/badge.svg)](https://matthiaskoenig.github.io/voxstrata-viewer/)
[![release](https://img.shields.io/github/v/release/matthiaskoenig/voxstrata-viewer?include_prereleases&sort=semver&filter=v*&label=release)](https://github.com/matthiaskoenig/voxstrata-viewer/releases)
[![license](https://img.shields.io/github/license/matthiaskoenig/voxstrata-viewer)](LICENSE)

> **Retired.** [Voxstrata Studio](https://github.com/matthiaskoenig/voxstrata-studio) replaces this
> viewer: it shows the same results natively and in the browser
> (<https://matthiaskoenig.github.io/voxstrata-studio/>), and builds and runs studies. This
> repository is archived; its releases and its site stay readable, and nothing here is developed
> further. [What replaces each page of the
> viewer](https://github.com/matthiaskoenig/voxstrata-studio/blob/main/docs/retiring-voxstrata-viewer.md).

The viewer of [voxstrata](https://github.com/matthiaskoenig/voxstrata)'s results in the browser. It
shows the fields and cell values of a simulation over time with WebGPU: on the mesh of a `result/4`
store of the finite elements, on the voxels of a `result/5` store of the voxel engine, on the slide
a scene was made from, and in 3D, cut by a plane, as iso-surfaces or as a volume. A `geometry/1`
store of vessel trees (`voxstrata import`) opens as tubes in 3D, coloured by tree or by a quantity. A store opens by
its URL (a static host or object storage), from a local folder, or from `voxstrata serve`, which
lists its stores and runs and announces each output time as it is written ([Watching
runs](https://matthiaskoenig.github.io/voxstrata-viewer/serve/)). The viewer also shows a run in the
browser while it is computed, with the browser build of voxstrata.

**Documentation and showcase: <https://matthiaskoenig.github.io/voxstrata-viewer/>**

What the viewer takes of the simulator it takes from two packages, pinned exactly in
`package.json`: `@voxstrata/contract` (the schemas, types and golden stores of the formats) and
`@voxstrata/wasm` (the browser build of the live pages).

## Quick start

Node 22.18 or later:

```bash
git clone https://github.com/matthiaskoenig/voxstrata-viewer && cd voxstrata-viewer
npm ci
npx vite      # the viewer on http://localhost:5173/, ?result=<url> opens a store
```

The checks, the end-to-end tests, the site, CI and releases are described in
[Development](https://matthiaskoenig.github.io/voxstrata-viewer/development/):

```bash
npm run lint && npm run typecheck && npm test
npx playwright install chromium && npm run e2e
```

## License

MIT, see [LICENSE](LICENSE). The browser build in `@voxstrata/wasm` carries its own notices.
