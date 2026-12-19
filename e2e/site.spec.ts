// The viewer's page of the site (docs/showcase/app) in Chromium, as scripts/bundle.sh
// assembles it and GitHub Pages serves it, on a store of voxstrata as its example: it opens its
// example by default, on S and P at the output time nearest the time its page names, the store and
// the slide of its URL parameters otherwise (at their first time, the slide's tiles drawn), takes
// the colour scheme of the documentation's palette (its own site's, also inside the element's
// shadow root, so in the built bundle), and holds at 390 px without horizontal scroll. The page of
// the 3D example (docs/showcase/app3d) opens its store in the 3D view, cut at mid-height, at the
// same time, and on the slice at mid-height one click (or `?view=2d`) away. The page of the vessel
// tree example (docs/showcase/vessels) opens its store in the 3D view on SI at 300 s (a store
// without SI on its first variable), cut across z through the terminal beads, its walls among the
// outlines. The page of the voxel example (docs/showcase/voxel) is the one viewer on a result/5
// store: it opens its run in the 3D view's volume with its record, and a store of another origin by
// `?result=`. The page of the cube trees (docs/showcase/trees) opens a geometry store, its set of
// 1000 trees, coloured by tree with the terminals and the hull, and the choice of the set opens
// another.
//
// The stores: the golden stores of the pinned @voxstrata/contract (fem-2d-lobule, fem-3d-lobule,
// fem-vessels and voxel-vessels), or the showcase's stores of showcase.lock.json, which
// `node scripts/showcase.mjs <dir>` fetches and VOXSTRATA_VIEWER_SITE_<PAGE>_STORE names, by the
// page of the lock (VOXSTRATA_VIEWER_SITE_APP_STORE, ..._APP3D_STORE, ..._VESSELS_STORE,
// ..._VOXEL_STORE, each a result.zarr; ..._TREES_STORE the folder of the page's sets, <name>/geometry.zarr),
// as the docs workflow tests the site it deploys. The site is served under /voxstrata-viewer/, as
// GitHub Pages serves a project site.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { PNG } from 'pngjs'
import { fixtureGrid, writeFixtureResult } from '../scripts/fixture-result'
import { SLIDE_UM_PER_PX, writeFixtureSlide, type Rgb } from '../scripts/fixture-slide'
import { serve, type Served } from '../scripts/serve'
import { bundle } from './live-site'
import { tagColour, tagNamesOf } from '../src/gpu/style'
import { box3 } from '../src/slice/plane'
import { openZarrResult } from '../src/source/zarr'
import { formatTimeParam, snapTime } from '../src/ui/playback'
import { goldenDir, type GoldenCase } from '../test/golden'

/** The longest a bundle may take (a build of the viewer). */
const BUNDLE_MS = 120_000

/**
 * The store of the page `page` (as showcase.lock.json names it) which its environment variable
 * VOXSTRATA_VIEWER_SITE_<PAGE>_STORE names (its result.zarr, a store of the showcase), else that of
 * the golden case `golden`.
 */
function storeOf(page: string, golden: GoldenCase): string {
  const named = process.env[`VOXSTRATA_VIEWER_SITE_${page.toUpperCase()}_STORE`]
  return named !== undefined && named !== '' ? named : join(goldenDir(golden), 'result.zarr')
}
/** The sets of the page of the cube trees which the test site holds (each the golden store). */
const TREES_SETS = ['cube-quad-1000', 'cube-quad-10']
/** The walls of the block of the vessel tree example. */
const VESSELS_WALLS = ['A_terminal', 'P_terminal', 'V_terminal', 'block']
/** The time (s) the vessel tree example's page opens its store at. */
const VESSELS_TIME = 300
/** The plane of the page of the vessel tree example, z in um: through 12 of the 33 terminal
 * beads. */
const VESSELS_CUT = 10_500

/** The time (s) and the variables the pages open their example at (docs/showcase/app*). */
const EXAMPLE_TIME = 960
const EXAMPLE_VARS = ['S', 'P']
/** The index of the output time of `times` nearest `seconds`, which a page opens at. */
function nearest(times: ArrayLike<number>, seconds: number): number {
  const t = snapTime(times, seconds)
  if (t === undefined) throw new Error('a store without output times')
  return t
}
/**
 * The query of a page's URL as it shows its example: the parameters `kept`, and where the store has
 * no output time `seconds`, the time it snapped to (the viewer leaves the address as the view shows
 * it).
 */
function exampleQuery(times: ArrayLike<number>, seconds: number, ...kept: string[]): string {
  const shown = times[nearest(times, seconds)] ?? 0
  const params = shown === seconds ? kept : [...kept, `time=${formatTimeParam(shown)}`]
  return params.length > 0 ? `?${params.join('&')}` : ''
}
/** What the panels show of an example of `times` as it opens. */
function exampleDrawn(times: ArrayLike<number>): string {
  const t = nearest(times, EXAMPLE_TIME)
  return EXAMPLE_VARS.map((id) => `field:${id}@${String(t)}`).join(' ')
}
/** The output times of the other store, s. */
const OTHER_TIMES = [0, 600]

/** The one colour of the synthetic slide. */
const SLIDE_RGB: Rgb = [200, 60, 40]
/** The slide's level 0, px square, and the square of it (px) the store's mesh covers. */
const SLIDE_PX = 1024
const MESH_PX: [number, number] = [448, 576]

let dir: string
/** The folder GitHub Pages serves: the site under `voxstrata-viewer/`. */
let site: string
let server: Served
/** The output times of the 2D example. */
let exampleTimes: Float64Array
/** The site served as GitHub Pages serves it (`serve`'s `gzip`). */
let pages: Served

test.beforeAll(async () => {
  test.setTimeout(4 * BUNDLE_MS + 60_000)
  dir = await mkdtemp(join(tmpdir(), 'voxstrata-viewer-site-'))
  site = join(dir, 'pages/voxstrata-viewer')
  await bundle(site, 'app', [`example=${storeOf('app', 'fem-2d-lobule')}`], BUNDLE_MS)
  await bundle(site, 'app3d', [`example=${storeOf('app3d', 'fem-3d-lobule')}`], BUNDLE_MS)
  await bundle(site, 'vessels', [`example=${storeOf('vessels', 'fem-vessels')}`], BUNDLE_MS)
  // the page of the cube trees: the golden geometry store as two of its sets, or the lock's stores
  // (VOXSTRATA_VIEWER_SITE_TREES_STORE: the folder of the page, <name>/geometry.zarr of each set)
  const trees = process.env.VOXSTRATA_VIEWER_SITE_TREES_STORE
  await bundle(
    site,
    'trees',
    TREES_SETS.map((name) =>
      trees !== undefined && trees !== ''
        ? `${name}=${join(trees, name, 'geometry.zarr')}`
        : `${name}=${goldenDir('geometry-cube-quad')}`,
    ),
    BUNDLE_MS,
  )
  await bundle(site, 'voxel', [`example=${storeOf('voxel', 'voxel-vessels')}`], BUNDLE_MS)
  const grid = fixtureGrid()
  await writeFixtureResult(join(site, 'stores/other'), {
    ...grid,
    times: OTHER_TIMES,
    written: OTHER_TIMES.length,
  })
  // a scene on the middle of the slide `small`, which shows around it (Zarr v3: no probe of a
  // missing zarr.json)
  const S = SLIDE_UM_PER_PX
  const [a, b] = MESH_PX.map((px) => px * S) as [number, number]
  await writeFixtureResult(join(site, 'stores/small'), {
    vertices: Float64Array.from([a, a, b, a, b, b, a, b]),
    triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]),
    times: [0],
    written: 1,
    field: () => Float64Array.from([0, 1, 2, 3]),
    slide: { name: 'small', um_per_px: S },
  })
  await writeFixtureSlide(join(site, 'slides'), 'small.zarr', {
    format: '0.5',
    shape: [SLIDE_PX, SLIDE_PX],
    levels: 3,
    tile: 256,
    um_per_px: S,
    name: 'small',
    pixel: () => SLIDE_RGB,
  })
  server = await serve(join(dir, 'pages'))
  // the same site as GitHub Pages serves it to a browser: whole files gzipped (their HEAD's
  // length the gzipped one), ranges of the files' own bytes
  pages = await serve(join(dir, 'pages'), { gzip: true })
  const example = await openZarrResult(
    `${server.url}voxstrata-viewer/showcase/app/example/result.zarr`,
  )
  exampleTimes = example.times
})

test.afterAll(async () => {
  await server.close()
  await pages.close()
  await rm(dir, { recursive: true, force: true })
})

/**
 * Where the link `name` of a page leads, resolved against the page's address: the links of the
 * showcase's headers lead to the overview, the site's first page.
 */
async function linkTarget(page: Page, name: string): Promise<string> {
  const href = await page.getByRole('link', { name }).getAttribute('href')
  return new URL(href ?? '', page.url()).href
}

/** The address of the site's first page (served under /voxstrata-viewer/), with `hash`. */
function siteUrl(page: Page, hash: string): string {
  return new URL(`/voxstrata-viewer/${hash}`, page.url()).href
}

// No console errors, page errors or failed responses in any test.
let errors: string[] = []
test.beforeEach(({ page }) => {
  errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${String(response.status())} ${response.url()}`)
  })
})
test.afterEach(() => {
  expect(errors).toEqual([])
})

/**
 * Opens the viewer's page with `query` and waits for its first frames, `drawn` (the example's
 * view by default).
 */
async function openPage(page: Page, query = '', drawn = exampleDrawn(exampleTimes)): Promise<void> {
  await page.goto(`${server.url}voxstrata-viewer/showcase/app/${query}`)
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready')
  await expect(viewer).toHaveAttribute('data-drawn', drawn)
  await expect(viewer).toHaveAttribute('data-busy', 'false')
}

/** Whether the page has no horizontal scroll. */
function noScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
}

test('site_page_opens_its_example', async ({ page }) => {
  await openPage(page)
  await expect(page).toHaveTitle('2D example - voxstrata-viewer')
  await expect(page.locator('body > header h1')).toHaveText('Viewer')
  expect(await linkTarget(page, 'about the viewer')).toBe(siteUrl(page, ''))
  await expect(page.locator('.head .status')).toHaveText(`${String(exampleTimes.length)} times`)
  await expect(page.getByRole('slider', { name: 'Time' })).toHaveValue(
    String(nearest(exampleTimes, EXAMPLE_TIME)),
  )
  // the example stays out of the URL: a link to the page is a link to whatever it shows first
  expect(new URL(page.url()).search).toBe(exampleQuery(exampleTimes, EXAMPLE_TIME))
  // the viewer fills the page below its header, without scroll
  const viewer = await page.locator('voxstrata-viewer').boundingBox()
  const header = await page.locator('body > header').boundingBox()
  expect(viewer && header && viewer.y).toBe(header && header.y + header.height)
  expect(viewer && viewer.y + viewer.height).toBe(page.viewportSize()?.height)
})

test('site_page_opens_the_store_and_slide_of_its_url', async ({ page }) => {
  // another store opens without the example's view: its first time, its first variable
  await openPage(
    page,
    `?result=${encodeURIComponent('../../stores/other/result.zarr')}`,
    'field:S@0',
  )
  await expect(page.locator('.head .status')).toHaveText(`${String(OTHER_TIMES.length)} times`)
  const result = `${server.url}voxstrata-viewer/stores/small/result.zarr`
  const slide = `${server.url}voxstrata-viewer/slides/small.zarr`
  await openPage(page, `?${new URLSearchParams({ result, slide }).toString()}`, 'field:S@0')
  await expect(page.getByRole('checkbox', { name: 'Slide' })).toBeChecked()
  await expect(page.locator('.slide-name')).toHaveText('small')
  await expect(page.locator('.viewer')).toHaveAttribute('data-busy', 'false', { timeout: 30_000 })
  // the slide's tiles are drawn: beside the mesh (the fitted view makes it the canvas's height,
  // the canvas is wider), the slide's colour, in full at the slide's opacity of 100 %
  await expect
    .poll(async () => {
      const png = PNG.sync.read(await page.locator('.mesh-view canvas').screenshot())
      const y = Math.round(png.height / 2)
      return [Math.round(png.width / 8), Math.round((7 * png.width) / 8)].map((x) => {
        const k = 4 * (y * png.width + x)
        const pixel = [png.data[k] ?? 0, png.data[k + 1] ?? 0, png.data[k + 2] ?? 0]
        return Math.max(...pixel.map((v, c) => Math.abs(v - (SLIDE_RGB[c] ?? 0))))
      })
    })
    .toEqual([0, 0])
})

test('site_page_opens_a_store_of_its_form_as_a_reload_shows_it', async ({ page }) => {
  // the example cannot be opened: the form asks for another store
  await page.route('**/showcase/app/example/result.zarr/zarr.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{' }),
  )
  await page.goto(`${server.url}voxstrata-viewer/showcase/app/`)
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'error')
  const other = `${server.url}voxstrata-viewer/stores/other/result.zarr`
  await page.getByLabel('Result URL').fill(other)
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  // it opens without the view of the example, as `?result=` does: a reload shows the same
  const view = async () => {
    await expect(viewer).toHaveAttribute('data-state', 'ready')
    await expect(viewer).toHaveAttribute('data-busy', 'false')
    return {
      drawn: await viewer.getAttribute('data-drawn'),
      time: await page.getByRole('slider', { name: 'Time' }).inputValue(),
    }
  }
  const opened = await view()
  expect(new URL(page.url()).searchParams.get('result')).toBe(other)
  await page.reload()
  expect(await view()).toEqual(opened)
  expect(opened).toEqual({ drawn: 'field:S@0', time: '0' })
})

test('site_page_takes_the_palette_of_the_documentation', async ({ page }) => {
  // the documentation's toggle set to dark (its "slate") in a system scheme of light
  await page.emulateMedia({ colorScheme: 'light' })
  // another project site of the origin chose light: its key is not this site's
  await page.addInitScript(() => {
    localStorage.setItem(
      '/voxstrata-viewer/.__palette',
      JSON.stringify({ index: 2, color: { media: '', scheme: 'slate', primary: 'indigo' } }),
    )
    localStorage.setItem(
      '/zz-other/.__palette',
      JSON.stringify({ index: 1, color: { media: '', scheme: 'default', primary: 'indigo' } }),
    )
  })
  await openPage(page)
  const dark = 'rgb(20, 23, 28)'
  const surface = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  expect(await surface()).toBe(dark)
  // inside the shadow root of the built element: its light-dark() tokens resolve to dark (a
  // build which rewrote them, `cssTarget`, would not)
  const inner = () =>
    page.evaluate(() => {
      const viewer = document
        .querySelector('voxstrata-viewer')
        ?.shadowRoot?.querySelector('.viewer')
      return viewer ? getComputedStyle(viewer).backgroundColor : ''
    })
  expect(await inner()).toBe(dark)
  // another site's choice alone sets nothing: the system's scheme, light
  await page.addInitScript(() => {
    localStorage.removeItem('/voxstrata-viewer/.__palette')
    localStorage.setItem(
      '/zz-other/.__palette',
      JSON.stringify({ index: 2, color: { media: '', scheme: 'slate', primary: 'indigo' } }),
    )
  })
  await openPage(page)
  expect(await surface()).toBe('rgb(255, 255, 255)')
  expect(await inner()).toBe('rgb(255, 255, 255)')
})

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`at 390 px, ${scheme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, colorScheme: scheme })

    test(`site_page_holds_at_390_px_${scheme}`, async ({ page }) => {
      await openPage(page)
      expect(await noScroll(page)).toBe(true)
      // the time bar plays through the example without moving the page's width
      await page.getByRole('slider', { name: 'Time' }).focus()
      await page.keyboard.press('End')
      await expect(page.locator('.viewer')).toHaveAttribute(
        'data-drawn',
        EXAMPLE_VARS.map((id) => `field:${id}@${String(exampleTimes.length - 1)}`).join(' '),
      )
      expect(await noScroll(page)).toBe(true)
    })
  })
}

test('site_3d_example_opens', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const store = await openZarrResult(
    `${server.url}voxstrata-viewer/showcase/app3d/example/result.zarr`,
  )
  const bounds = box3(store.mesh.vertices)
  const mid = Math.round(((bounds.min[2] + bounds.max[2]) / 2) * 10) / 10
  await page.goto(`${server.url}voxstrata-viewer/showcase/app3d/?view=2d`)
  await expect(page).toHaveTitle('3D example - voxstrata-viewer')
  await expect(page.locator('body > header h1')).toHaveText('Viewer, 3D example')
  expect(await linkTarget(page, 'about the 3D example')).toBe(siteUrl(page, '#the-3d-example'))
  // its store on the slice across z at mid-height, S and P at the example's time
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready')
  await expect(viewer).toHaveAttribute('data-drawn', exampleDrawn(store.times), {
    timeout: 60_000,
  })
  await expect(viewer).toHaveAttribute(
    'data-drawn-slice',
    EXAMPLE_VARS.map(() => `z:${String(mid)}`).join(' '),
  )
  await expect(viewer).toHaveAttribute('data-busy', 'false', { timeout: 60_000 })
  await expect(page.locator('.head .status')).toHaveText(`${String(store.times.length)} times`)
  await expect(page.getByRole('radio', { name: 'z' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByLabel('Slice position, µm')).toHaveValue(String(mid))
  // the slice is drawn in each panel: much of the stage is not its background (its top left)
  for (const panel of EXAMPLE_VARS.keys()) {
    const canvas = page.locator('.mesh-view canvas').nth(panel)
    const png = PNG.sync.read(await canvas.screenshot())
    const bg = png.data.subarray(0, 3).join()
    let drawn = 0
    for (let k = 0; k < png.data.length; k += 4) {
      if (png.data.subarray(k, k + 3).join() !== bg) drawn++
    }
    expect(drawn / (png.width * png.height)).toBeGreaterThan(0.3)
  }
  // the example and its slice stay out of the URL
  expect(new URL(page.url()).search).toBe(exampleQuery(store.times, EXAMPLE_TIME, 'view=2d'))
  // the viewer fills the page below its header
  const element = await page.locator('voxstrata-viewer').boundingBox()
  expect(element && element.y + element.height).toBe(page.viewportSize()?.height)
})

test('the 3D example opens in the 3D view', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const store = await openZarrResult(
    `${server.url}voxstrata-viewer/showcase/app3d/example/result.zarr`,
  )
  const bounds = box3(store.mesh.vertices)
  const mid = Math.round(((bounds.min[2] + bounds.max[2]) / 2) * 10) / 10
  await page.goto(`${server.url}voxstrata-viewer/showcase/app3d/`)
  // S and P at the example's time, in the 3D view cut at mid-height, the side below kept
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready')
  await expect(viewer).toHaveAttribute('data-drawn', exampleDrawn(store.times), {
    timeout: 60_000,
  })
  await expect(viewer).toHaveAttribute(
    'data-drawn-slice',
    EXAMPLE_VARS.map(() => `3d:z:${String(mid)}:below`).join(' '),
    { timeout: 60_000 },
  )
  await expect(viewer).toHaveAttribute('data-busy', 'false', { timeout: 60_000 })
  const views = page.getByRole('radiogroup', { name: 'View' })
  const radio = (name: string) => views.getByRole('radio', { name, exact: true })
  await expect(radio('3D view')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('checkbox', { name: 'Clip', exact: true })).toBeChecked()
  await expect(page.getByLabel('Slice position, µm')).toHaveValue(String(mid))
  // each panel draws the lobule: much of its canvas is not the background (its top left)
  const canvases = page.locator('.mesh-view3d canvas')
  await expect(canvases).toHaveCount(EXAMPLE_VARS.length)
  for (const panel of EXAMPLE_VARS.keys()) {
    const png = PNG.sync.read(await canvases.nth(panel).screenshot())
    const bg = png.data.subarray(0, 3).join()
    let drawn = 0
    for (let k = 0; k < png.data.length; k += 4) {
      if (png.data.subarray(k, k + 3).join() !== bg) drawn++
    }
    expect(drawn / (png.width * png.height)).toBeGreaterThan(0.25)
  }
  // the example's view stays out of the URL
  expect(new URL(page.url()).search).toBe(exampleQuery(store.times, EXAMPLE_TIME))
  // the 2D slice one click away, kept by a reload; the 3D view one click back
  await radio('2D slice').click()
  await expect(viewer).toHaveAttribute(
    'data-drawn-slice',
    EXAMPLE_VARS.map(() => `z:${String(mid)}`).join(' '),
  )
  expect(new URL(page.url()).searchParams.get('view')).toBe('2d')
  await page.reload()
  await expect(viewer).toHaveAttribute(
    'data-drawn-slice',
    EXAMPLE_VARS.map(() => `z:${String(mid)}`).join(' '),
    { timeout: 60_000 },
  )
  await expect(radio('2D slice')).toHaveAttribute('aria-checked', 'true')
  await radio('3D view').click()
  // as long as the first picture may take: the 3D view's first draw on SwiftShader took more
  // than the default 5 s on a machine at a load of 40
  await expect(viewer).toHaveAttribute(
    'data-drawn-slice',
    EXAMPLE_VARS.map(() => `3d:z:${String(mid)}:below`).join(' '),
    { timeout: 60_000 },
  )
  expect(new URL(page.url()).searchParams.get('view')).toBe('3d')
})

test('the vessel example opens in the 3D view', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const store = await openZarrResult(
    `${server.url}voxstrata-viewer/showcase/vessels/example/result.zarr`,
  )
  const at = nearest(store.times, VESSELS_TIME)
  await page.goto(`${server.url}voxstrata-viewer/showcase/vessels/`)
  await expect(page).toHaveTitle('Vessel tree example - voxstrata-viewer')
  await expect(page.locator('body > header h1')).toHaveText('Viewer, vessel tree example')
  expect(await linkTarget(page, 'about the vessel tree example')).toBe(
    siteUrl(page, '#the-vessel-tree-example'),
  )
  // the MRI signal SI of the cells at 300 s (a store without it, as the golden one, on its first
  // variable at the nearest time), in the 3D view cut by the plane of the page, the side below kept
  const real = store.meta.cell_values.includes('SI')
  const first = store.meta.fields[0]?.id ?? ''
  const shown = real ? 'cells:SI' : `field:${first}`
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-drawn', `${shown}@${String(at)}`, { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-drawn-slice', `3d:z:${String(VESSELS_CUT)}:below`, {
    timeout: 60_000,
  })
  await expect(viewer).toHaveAttribute('data-busy', 'false', { timeout: 60_000 })
  await expect(page.locator('.head .status')).toHaveText(`${String(store.times.length)} times`)
  await expect(page.getByRole('slider', { name: 'Time' })).toHaveValue(String(at))
  const views = page.getByRole('radiogroup', { name: 'View' })
  await expect(views.getByRole('radio', { name: '3D view', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(page.getByRole('checkbox', { name: 'Clip', exact: true })).toBeChecked()
  // the walls of the block listed among the outlines: the terminal beads and the block's faces
  // with the colours of their outlines, no two the same: arterial, portal and venous apart
  const outlines = page.getByRole('list', { name: 'Outlines' }).getByRole('listitem')
  const swatches = new Map(
    await outlines.evaluateAll((items) =>
      items.map((item) => {
        const swatch = item.querySelector('.swatch')
        return [
          item.textContent.trim(),
          swatch ? getComputedStyle(swatch).backgroundColor : '',
        ] as const
      }),
    ),
  )
  const tags = tagNamesOf(store.mesh)
  expect(tags.sort()).toEqual([...VESSELS_WALLS, 'tissue'].sort())
  for (const wall of VESSELS_WALLS) {
    expect(swatches.get(wall.replaceAll('_', ' '))).toBe(`rgb(${tagColour(wall, tags).join(', ')})`)
  }
  expect(new Set(swatches.values()).size).toBe(swatches.size)
  // the block is drawn: much of the canvas is not the background (its top left)
  const png = PNG.sync.read(await page.locator('.mesh-view3d canvas').screenshot())
  const bg = png.data.subarray(0, 3).join()
  let drawn = 0
  for (let k = 0; k < png.data.length; k += 4) {
    if (png.data.subarray(k, k + 3).join() !== bg) drawn++
  }
  expect(drawn / (png.width * png.height)).toBeGreaterThan(0.2)
  // the example's view stays out of the URL (the store's first variable, not the page's, in it)
  expect(new URL(page.url()).search).toBe(
    exampleQuery(store.times, VESSELS_TIME, ...(real ? [] : [`vars=${first}`])),
  )
})

test('the cube trees page opens its set and switches to another', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${server.url}voxstrata-viewer/showcase/trees/`)
  await expect(page).toHaveTitle('Cube trees - voxstrata-viewer')
  await expect(page.locator('body > header h1')).toHaveText('Viewer, cube trees')
  expect(await linkTarget(page, 'about the cube trees')).toBe(siteUrl(page, '#the-cube-trees'))
  // the set of 1000 trees, coloured by tree, with its terminals by tree and its hull
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-drawn', 'geometry:tree', { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-busy', 'false')
  const title = page.locator('.geometry-view h1')
  await expect(title).toHaveAttribute('title', /\/trees\/cube-quad-1000\/geometry\.zarr\/?$/)
  await expect(page.locator('select[name="colour"]')).toHaveValue('tree')
  await expect(page.locator('select[name="terminals"]')).toHaveValue('1')
  await expect(page.locator('input[name="hull"]')).toBeChecked()
  const sets = page.getByRole('radiogroup', { name: 'Trees' })
  await expect(sets.getByRole('radio')).toHaveText(['10', '100', '1000', '10000', '100000'])
  await expect(sets.getByRole('radio', { name: '1000', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  // tubes are drawn: much of the canvas is not the background (its top left)
  const png = PNG.sync.read(await page.locator('.geometry-view canvas').screenshot())
  const bg = png.data.subarray(0, 3).join()
  let drawn = 0
  for (let k = 0; k < png.data.length; k += 4) {
    if (png.data.subarray(k, k + 3).join() !== bg) drawn++
  }
  expect(drawn / (png.width * png.height)).toBeGreaterThan(0.01)
  // the set of 10 trees opens, the colour and the terminals kept
  await sets.getByRole('radio', { name: '10', exact: true }).click()
  await expect(title).toHaveAttribute('title', /\/trees\/cube-quad-10\/geometry\.zarr\/?$/)
  await expect(sets.getByRole('radio', { name: '10', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(viewer).toHaveAttribute('data-drawn', 'geometry:tree', { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-busy', 'false')
  await expect(page.locator('select[name="colour"]')).toHaveValue('tree')
  await expect(page.locator('select[name="terminals"]')).toHaveValue('1')
})

/** The view the voxel example's page opens its store in, as `?view=` and `?mode=` take it. */
const VOXEL_VIEW = '&view=3d&mode=volume'

test('the voxel example opens in the one viewer', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  // on GitHub Pages: a shard's index is read by a suffix range, not by a HEAD's gzipped length
  await page.goto(`${pages.url}voxstrata-viewer/showcase/voxel/`)
  await shown(page)
  // the page's own view, out of the URL
  expect(new URL(page.url()).search).toBe('')
})

test('the voxel example shows the record of its run', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${pages.url}voxstrata-viewer/showcase/voxel/`)
  await shown(page)
  // the record of the run: its wall time, its phases and its batches' runtimes (each of the bile
  // study: its two fields, of two phases, are two batches)
  const viewer = page.locator('voxstrata-viewer')
  await viewer.getByRole('button', { name: 'About this run' }).click()
  const about = viewer.getByRole('dialog', { name: 'About this run' })
  await expect(about.locator('[data-section="Run"] dt:text-is("Wall time") + dd')).toHaveText(/\d/)
  await expect(about.locator('[data-phase="transport"]')).toHaveCount(1)
  await expect(about.locator('[data-batch] th')).toHaveText(['ged', 'ged_bile'])
})

test('the voxel page opens a store of another origin', async ({ page }) => {
  // the page from one server, the store from another (a local viewer and `scripts/serve.ts`, or a
  // host of the stores): the shard's index by an explicit range, which needs no CORS preflight
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  const store = `${server.url}voxstrata-viewer/showcase/voxel/example/result.zarr`
  await page.goto(
    `${pages.url}voxstrata-viewer/showcase/voxel/?result=${encodeURIComponent(store)}${VOXEL_VIEW}`,
  )
  await shown(page)
})

/**
 * The voxel page's title and its link to the docs, and its store in the one viewer drawn in the 3D
 * view's volume of ged, every brick arrived.
 */
async function shown(page: Page): Promise<void> {
  await expect(page).toHaveTitle('Voxel example - voxstrata-viewer')
  expect(await linkTarget(page, 'about voxel results')).toBe(siteUrl(page, '#voxel-results'))
  await expect(page.locator('voxstrata-viewer')).toHaveCount(1)
  const viewer = page.locator('voxstrata-viewer .viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-drawn', /^field:ged@\d+$/, { timeout: 60_000 })
  await expect(viewer).toHaveAttribute('data-busy', 'false', { timeout: 60_000 })
  await expect(page.getByRole('radio', { name: '3D view' })).toBeChecked()
  await expect(page.getByLabel('3D mode')).toHaveValue('volume')
  const stats = await page.evaluate(() => window.voxelEngine?.stats())
  expect(stats?.resident).toBeGreaterThan(0)
  expect(stats?.failed).toBe(0)
  expect(stats?.frames).toBeGreaterThan(0)
}
