// The geometry renderer in Chromium with WebGPU (SwiftShader): the golden geometry/1 store
// `geometry-cube-quad` (four trees of 21 edges, 44 terminals, the hull of the cube they fill)
// drawn without a mesh: the trees as tubes or lines in their trees' colours or a quantity's through
// the colour map, the terminals as dots of 4 device px, the hull's 12 edges in grey, read from
// screenshots of the canvas (what a user sees).
import { writeFile } from 'node:fs/promises'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { PNG } from 'pngjs'
import { serve, type Served } from '../scripts/serve'
import { colormaps, sampleColormap } from '../src/gpu/colormap'
import type { Vec3 } from '../src/gpu3d/orbit'
import type { Box3 } from '../src/slice/plane'
import { goldenDir } from '../test/golden'

/** The page background of the harness (geometry.html), which nothing drawn has. */
const BACKGROUND = [240, 128, 0] as const

let server: Served
let url: string

test.beforeAll(async () => {
  server = await serve(goldenDir('geometry-cube-quad'))
  url = server.url
})

test.afterAll(async () => {
  await server.close()
})

let errors: string[] = []
test.beforeEach(({ page }) => {
  errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
})
test.afterEach(() => {
  expect(errors).toEqual([])
})

test.use({ viewport: { width: 800, height: 700 } })

interface Opened {
  box: Box3
  hull: Box3 | undefined
  trees: string[]
}

/** The store opened and drawn whole: tubes by tree, the terminals, the hull. */
async function open(page: Page): Promise<Opened> {
  await page.goto('/e2e/harness/geometry.html')
  await page.waitForFunction(() => 'geometry' in window)
  return page.evaluate((u) => window.geometry.open(u), url)
}

const style = (page: Page, s: 'tubes' | 'lines' | 'off') =>
  page.evaluate((x) => window.geometry.style(x), s)
const terminals = (page: Page, how: 'off' | 'neutral' | 'tree') =>
  page.evaluate((x) => window.geometry.terminals(x), how)
const hull = (page: Page, on: boolean) => page.evaluate((x) => window.geometry.hull(x), on)
const trees = (page: Page, shown: string[]) => page.evaluate((x) => window.geometry.trees(x), shown)
/** The colours the renderer draws (the harness's `palette`). */
const palette = (page: Page) => page.evaluate(() => window.geometry.palette())
const stats = (page: Page) => page.evaluate(() => window.geometry.stats())
const toPx = (page: Page, points: Vec3[]) => page.evaluate((p) => window.geometry.toPx(p), points)

async function shot(page: Page): Promise<PNG> {
  return PNG.sync.read(await page.locator('#geometry').screenshot({ animations: 'disabled' }))
}

/** The colour of the pixel at CSS px `at` (device px: the page's scale is 1). */
function rgb(png: PNG, at: readonly [number, number]): [number, number, number] {
  const k = 4 * (Math.floor(at[1]) * png.width + Math.floor(at[0]))
  return [png.data[k] ?? -1, png.data[k + 1] ?? -1, png.data[k + 2] ?? -1]
}

/** Within `tolerance` of `expected` on every channel. */
function near(actual: readonly number[], expected: readonly number[], tolerance = 3): boolean {
  return [0, 1, 2].every((c) => Math.abs((actual[c] ?? 0) - (expected[c] ?? 0)) <= tolerance)
}

/** The pixels of `png` within `tolerance` of `colour`. */
function count(png: PNG, colour: readonly number[], tolerance = 3): number {
  let n = 0
  for (let k = 0; k < png.data.length; k += 4) {
    if (near([png.data[k] ?? 0, png.data[k + 1] ?? 0, png.data[k + 2] ?? 0], colour, tolerance)) n++
  }
  return n
}

/** The pixels of `png` which show something but the page. */
const drawn = (png: PNG) => png.width * png.height - count(png, BACKGROUND, 0)

/**
 * How much of `colour` over the page `actual` is (premultiplied, as the passes blend and the
 * multisampled target resolves a line's partial coverage of a pixel): 0 the page, 1 the colour;
 * NaN for a pixel no blend of the two (within `tolerance` on every channel).
 */
function coverage(actual: readonly number[], colour: readonly number[], tolerance = 4): number {
  const channels = [0, 1, 2] as const
  const d = channels.map((c) => (colour[c] ?? 0) - BACKGROUND[c])
  const a = channels.map((c) => (actual[c] ?? 0) - BACKGROUND[c])
  const dot = (u: number[], v: number[]) =>
    channels.reduce<number>((s, c) => s + (u[c] ?? 0) * (v[c] ?? 0), 0)
  const alpha = dot(a, d) / dot(d, d)
  const blend = channels.map((c) => BACKGROUND[c] + alpha * (d[c] ?? 0))
  return near(actual, blend, tolerance) ? alpha : NaN
}

/** The most `colour` covers of a pixel of `png` within `reach` px of `at` (`coverage`). */
function most(
  png: PNG,
  at: readonly [number, number],
  colour: readonly number[],
  reach = 1,
): number {
  let best = 0
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const [x, y] = [Math.floor(at[0]) + dx, Math.floor(at[1]) + dy]
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue
      const alpha = coverage(rgb(png, [x, y]), colour)
      if (alpha > best) best = alpha
    }
  }
  return best
}

/** The 12 edges of `box`, each its two corners. */
function edgesOf(box: Box3): [Vec3, Vec3][] {
  const corner = (k: number): Vec3 =>
    [0, 1, 2].map((a) => ((k >> a) & 1 ? box.max[a as 0] : box.min[a as 0])) as Vec3
  const edges: [Vec3, Vec3][] = []
  for (let k = 0; k < 8; k++) {
    for (let a = 0; a < 3; a++) if (!((k >> a) & 1)) edges.push([corner(k), corner(k | (1 << a))])
  }
  return edges
}

/** Keeps a screenshot of the canvas on the neutral background, for the review by eye. */
async function save(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => {
    window.geometry.background('neutral')
  })
  await writeFile(testInfo.outputPath(name), PNG.sync.write(await shot(page)))
  await page.evaluate(() => {
    window.geometry.background('sentinel')
  })
}

test.describe('the geometry renderer: trees, terminals and hull without a mesh', () => {
  test('the trees as tubes show the colour of each tree', async ({ page }, testInfo) => {
    const { trees: names } = await open(page)
    const colours = await palette(page)
    expect(names).toEqual(['A', 'B', 'P', 'V'])
    expect(await stats(page)).toMatchObject({ segments: 84, points: 44 })
    await save(page, testInfo, 'geometry-tubes.png')
    await terminals(page, 'off')
    await hull(page, false)
    const png = await shot(page)
    for (const name of names) {
      // the middle of a tube facing the camera is lit fully: its tree's colour
      const colour = colours.trees[name] ?? []
      expect(count(png, colour), `pixels of tree ${name}`).toBeGreaterThan(0)
    }
  })

  test('the trees coloured by a quantity show both ends of the colour map', async ({
    page,
  }, testInfo) => {
    await open(page)
    await terminals(page, 'off')
    await hull(page, false)
    const values = await page.evaluate(() => window.geometry.values('nodes/pressures'))
    const sorted = [...values].sort((a, b) => a - b)
    // a quarter of the edges at or below the low end, a quarter at or above the high end
    const range: [number, number] = [
      sorted[Math.floor(sorted.length / 4)] ?? NaN,
      sorted[Math.floor((3 * sorted.length) / 4)] ?? NaN,
    ]
    await page.evaluate((r) => window.geometry.colour('nodes/pressures', 'viridis', r), range)
    await save(page, testInfo, 'geometry-pressures.png')
    const png = await shot(page)
    expect(count(png, sampleColormap(colormaps.viridis, 0)), 'the low end').toBeGreaterThan(0)
    expect(count(png, sampleColormap(colormaps.viridis, 1)), 'the high end').toBeGreaterThan(0)
    // the same as lines, unlit
    await style(page, 'lines')
    const lines = await shot(page)
    expect(count(lines, sampleColormap(colormaps.viridis, 0)), 'low, lines').toBeGreaterThan(0)
    expect(count(lines, sampleColormap(colormaps.viridis, 1)), 'high, lines').toBeGreaterThan(0)
  })

  test('the trees as lines draw fewer pixels than as tubes, in their colours', async ({
    page,
  }, testInfo) => {
    const { trees: names } = await open(page)
    const colours = await palette(page)
    await terminals(page, 'off')
    await hull(page, false)
    const tubes = drawn(await shot(page))
    await style(page, 'lines')
    expect(await stats(page)).toMatchObject({ segments: 84, points: 0 })
    await save(page, testInfo, 'geometry-lines.png')
    const png = await shot(page)
    const lines = drawn(png)
    expect(lines).toBeGreaterThan(0)
    expect(lines).toBeLessThan(tubes)
    for (const name of names) {
      expect(count(png, colours.trees[name] ?? []), `pixels of tree ${name}`).toBeGreaterThan(0)
    }
    await style(page, 'off')
    expect(drawn(await shot(page))).toBe(0)
    expect((await stats(page)).segments).toBe(0)
  })

  test('the terminals are dots of 4 device px, neutral or by tree', async ({ page }, testInfo) => {
    const { trees: names } = await open(page)
    const colours = await palette(page)
    await style(page, 'off')
    await hull(page, false)
    const { position, tree } = await page.evaluate(() => window.geometry.terminalsOf())
    expect(tree).toHaveLength(44)
    const at = await toPx(
      page,
      tree.map((_, k): Vec3 => [
        position[3 * k] ?? NaN,
        position[3 * k + 1] ?? NaN,
        position[3 * k + 2] ?? NaN,
      ]),
    )
    const { neutral } = await palette(page)
    let png = await shot(page)
    // every terminal's pixel in the neutral colour; nothing else: 44 dots of 4 x 4 px at most
    for (const [k, p] of at.entries()) {
      expect(near(rgb(png, p), neutral), `terminal ${String(k)} at ${String(p)}`).toBe(true)
    }
    expect(drawn(png)).toBeLessThanOrEqual(44 * 16)
    // a dot spans 2 px each way of its point: the 3 x 3 px about it covered whole, nothing of the
    // pixels 3 px off (where no other dot is)
    const alone = at.filter((p, k) =>
      at.every((q, j) => j === k || Math.hypot(p[0] - q[0], p[1] - q[1]) > 8),
    )
    expect(alone.length).toBeGreaterThan(0)
    for (const [x, y] of alone) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const p: [number, number] = [x + dx, y + dy]
          expect(near(rgb(png, p), neutral), `the dot at ${String(p)}`).toBe(true)
        }
      }
      for (const [dx, dy] of [
        [3, 0],
        [-3, 0],
        [0, 3],
        [0, -3],
      ] as const) {
        const p: [number, number] = [x + dx, y + dy]
        expect(near(rgb(png, p), BACKGROUND, 0), `beside the dot at ${String(p)}`).toBe(true)
      }
    }
    // by tree: each tree's colour at one of its terminals at least (those of two trees side by
    // side are drawn as the nearer one)
    await terminals(page, 'tree')
    png = await shot(page)
    await hull(page, true)
    await save(page, testInfo, 'geometry-terminals.png')
    await hull(page, false)
    for (const [t, name] of names.entries()) {
      const colour = colours.trees[name] ?? []
      const shown = at.filter((p, k) => tree[k] === t && near(rgb(png, p), colour))
      expect(shown.length, `terminals of tree ${name}`).toBeGreaterThan(0)
    }
    await terminals(page, 'off')
    expect(drawn(await shot(page))).toBe(0)
    expect((await stats(page)).points).toBe(0)
  })

  test('the hull is drawn as its 12 edges in grey', async ({ page }, testInfo) => {
    const { hull: box } = await open(page)
    if (!box) throw new Error('the golden store has a hull')
    await style(page, 'off')
    await terminals(page, 'off')
    await save(page, testInfo, 'geometry-hull.png')
    const png = await shot(page)
    const { hull: grey } = await palette(page)
    const edges = edgesOf(box)
    expect(edges).toHaveLength(12)
    const along = edges.flatMap(([a, b]) =>
      [0.25, 0.5, 0.75].map(
        (t): Vec3 => [0, 1, 2].map((x) => a[x as 0] + t * (b[x as 0] - a[x as 0])) as Vec3,
      ),
    )
    const px = await toPx(page, along)
    // a line of 1 px covers half a pixel or more within a pixel of its place, in its colour
    const covered = px.map((p) => most(png, p, grey))
    expect(
      covered.filter((alpha) => alpha < 0.5),
      `grey along the edges: ${String(covered)}`,
    ).toEqual([])
    await hull(page, false)
    expect(drawn(await shot(page))).toBe(0)
  })

  test('all trees hidden leave the hull and the terminals', async ({ page }) => {
    await open(page)
    await style(page, 'off')
    const without = await shot(page)
    expect(drawn(without)).toBeGreaterThan(0)
    await style(page, 'tubes')
    await trees(page, [])
    expect(await stats(page)).toMatchObject({ segments: 0, points: 44 })
    expect((await shot(page)).data.equals(without.data)).toBe(true)
    await style(page, 'lines')
    expect(await stats(page)).toMatchObject({ segments: 0, points: 44 })
    expect((await shot(page)).data.equals(without.data)).toBe(true)
  })
})
