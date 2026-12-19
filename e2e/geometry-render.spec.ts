// The geometry renderer in Chromium with WebGPU (SwiftShader): the golden geometry/1 store
// `geometry-cube-quad` (four trees of 21 edges, 44 terminals, the hull of the cube they fill)
// drawn without a mesh: the trees as tubes or lines in their trees' colours or a quantity's through
// the colour map, the terminals of the trees shown as round dots of 6 CSS px in a darker ring of 1
// CSS px (times the pixel ratio; over their own tubes from any side, behind other tubes), the
// hull's 12 edges in grey, read from screenshots of the canvas (what a user sees).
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

/**
 * The pixels of the core of a dot at `at` (px): those whose centres lie within 1.4 px of it, which
 * the dot's colour fills whole (it is whole within 1.5 px, its ring's inner edge smoothed from
 * there to 2.5 px).
 */
function dotCore(at: readonly [number, number]): [number, number][] {
  const core: [number, number][] = []
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const p: [number, number] = [Math.floor(at[0]) + dx, Math.floor(at[1]) + dy]
      if (Math.hypot(p[0] + 0.5 - at[0], p[1] + 0.5 - at[1]) <= 1.4) core.push(p)
    }
  }
  return core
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

/**
 * How much of a pixel `fill` and `ring` cover, summed over the pixels of `png` within `reach` px of
 * `at` (each pixel the page blended with the two, the share of each its least squares fit).
 */
function dotShares(
  png: PNG,
  at: readonly [number, number],
  fill: readonly number[],
  ring: readonly number[],
  reach: number,
): { fill: number; ring: number } {
  const channels = [0, 1, 2] as const
  const f = channels.map((c) => (fill[c] ?? 0) - BACKGROUND[c])
  const r = channels.map((c) => (ring[c] ?? 0) - BACKGROUND[c])
  const dot = (u: number[], v: number[]) =>
    channels.reduce<number>((sum, c) => sum + (u[c] ?? 0) * (v[c] ?? 0), 0)
  const [ff, fr, rr] = [dot(f, f), dot(f, r), dot(r, r)]
  const det = ff * rr - fr * fr
  const out = { fill: 0, ring: 0 }
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const actual = rgb(png, [Math.floor(at[0]) + dx, Math.floor(at[1]) + dy])
      const a = channels.map((c) => actual[c] - BACKGROUND[c])
      const [af, ar] = [dot(a, f), dot(a, r)]
      out.fill += (af * rr - ar * fr) / det
      out.ring += (ar * ff - af * fr) / det
    }
  }
  return out
}

/** The terminals' points on the canvas (CSS px), and their trees. */
async function terminalPx(page: Page): Promise<{ at: [number, number][]; tree: number[] }> {
  const { position, tree } = await page.evaluate(() => window.geometry.terminalsOf())
  const at = await toPx(
    page,
    tree.map((_, k): Vec3 => [
      position[3 * k] ?? NaN,
      position[3 * k + 1] ?? NaN,
      position[3 * k + 2] ?? NaN,
    ]),
  )
  return { at, tree }
}

/** The points of `at` with no other within `gap` px. */
const alone = (at: [number, number][], gap: number) =>
  at.filter((p, k) => at.every((q, j) => j === k || Math.hypot(p[0] - q[0], p[1] - q[1]) > gap))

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

  test('the terminals are round dots of 6 CSS px in a darker ring, neutral or by tree', async ({
    page,
  }, testInfo) => {
    const { trees: names } = await open(page)
    const colours = await palette(page)
    await style(page, 'off')
    await hull(page, false)
    const { at, tree } = await terminalPx(page)
    expect(tree).toHaveLength(44)
    const { neutral, ring } = await palette(page)
    let png = await shot(page)
    // every terminal's pixel in the neutral colour; nothing else: 44 dots of 6 x 6 px at most
    for (const [k, p] of at.entries()) {
      expect(near(rgb(png, p), neutral), `terminal ${String(k)} at ${String(p)}`).toBe(true)
    }
    expect(drawn(png)).toBeLessThanOrEqual(44 * 36)
    // a dot is a disc 3 px in radius about its point: its colour within 2 px (4 pi px, 12.6), a
    // ring 1 px wide (5 pi px, 15.7), its core (the pixels within 1.4 px) its colour whole,
    // nothing of the pixels 4 px off; round, not square: the pixels 3 px off each way (3.5 px and
    // more from its point, within its square where it is square) not drawn
    const lone = alone(at, 10)
    expect(lone.length).toBeGreaterThan(0)
    for (const [x, y] of lone) {
      const shares = dotShares(png, [x, y], neutral, ring, 4)
      const [fill, band] = [4 * Math.PI, 5 * Math.PI]
      expect(Math.abs(shares.fill - fill), `the fill of the dot at ${String([x, y])}`).toBeLessThan(
        3,
      )
      expect(Math.abs(shares.ring - band), `the ring of the dot at ${String([x, y])}`).toBeLessThan(
        4,
      )
      const core = dotCore([x, y])
      expect(core.length).toBeGreaterThanOrEqual(4)
      for (const p of core) {
        expect(near(rgb(png, p), neutral), `the dot at ${String(p)}`).toBe(true)
      }
      for (const [dx, dy] of [
        [4, 0],
        [-4, 0],
        [0, 4],
        [0, -4],
      ] as const) {
        const p: [number, number] = [x + dx, y + dy]
        expect(near(rgb(png, p), BACKGROUND, 0), `beside the dot at ${String(p)}`).toBe(true)
      }
      for (const [dx, dy] of [
        [3, 3],
        [-3, 3],
        [3, -3],
        [-3, -3],
      ] as const) {
        const p: [number, number] = [x + dx, y + dy]
        expect(near(rgb(png, p), BACKGROUND, 0), `the corner of the dot at ${String(p)}`).toBe(true)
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

  test('a terminal shows over its own tube from any side, and behind another tube not', async ({
    page,
  }, testInfo) => {
    const { trees: names } = await open(page)
    await hull(page, false)
    // the dots in the neutral colour, which no lit tube has
    const { neutral } = await palette(page)
    const { position, tree: terminalTree } = await page.evaluate(() =>
      window.geometry.terminalsOf(),
    )
    const { start, end, radius, tree, first, tubes } = await page.evaluate(() =>
      window.geometry.vesselsOf(),
    )
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    /**
     * How far the ray from `a` along the unit `d` goes before it leaves the round-ended tube of
     * radius `r` from `a` to `b` (shaders/points.wgsl `leaves`).
     */
    const leaves = (a: Vec3, d: Vec3, b: Vec3, r: number) => {
      const ab = sub(b, a)
      const len = Math.hypot(...ab)
      let t = r
      const along = dot(d, ab) / len
      const across = Math.sqrt(Math.max(1 - along * along, 0))
      if (across > 0 && (r / across) * along >= 0 && (r / across) * along <= len) {
        t = Math.max(t, r / across)
      }
      const h = dot(d, ab)
      const disc = h * h - (len * len - r * r)
      if (disc >= 0) t = Math.max(t, h + Math.sqrt(disc))
      return t
    }
    const point = (a: number[], k: number): Vec3 => [
      a[3 * k] ?? NaN,
      a[3 * k + 1] ?? NaN,
      a[3 * k + 2] ?? NaN,
    ]
    const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    const unit = (a: Vec3): Vec3 => a.map((x) => x / Math.hypot(...a)) as Vec3
    const mix = (a: Vec3, b: Vec3, s: number, t: number): Vec3 =>
      unit([0, 1, 2].map((x) => s * a[x as 0] + t * b[x as 0]) as Vec3)
    /** The camera on `target` from the direction `u` (to the eye) at `distance`. */
    const from = (target: Vec3, u: Vec3, distance: number) => ({
      target,
      yaw: Math.atan2(u[1], u[0]),
      pitch: Math.asin(Math.max(-1, Math.min(1, u[2]))),
      distance,
    })
    /** Whether the core of a dot about the canvas's centre (where the target is) is the dot's. */
    const dotShown = async (name: string) => {
      const png = await shot(page)
      await save(page, testInfo, `geometry-terminal-${name}.png`)
      return dotCore([png.width / 2, png.height / 2]).every((p) => near(rgb(png, p), neutral))
    }
    /** The widest radius of the segments with an end at `p`. */
    const widestAt = (p: Vec3) =>
      Math.max(
        0,
        ...radius.map((R, k) =>
          [point(start, k), point(end, k)].some((q) => q.every((x, a) => x === p[a])) ? R : 0,
        ),
      )
    /**
     * Whether `p` lies in a tube (or near one: a fifth more than its radius) of a segment without
     * an end at `p`: a tube is a cone up to the widest segment at its end (tubes.ts `tubeSet`).
     */
    const inside = (p: Vec3) =>
      radius.some((R, k) => {
        const [a, b] = [point(start, k), point(end, k)]
        if ([a, b].some((q) => q.every((x, i) => x === p[i]))) return false
        const ab = sub(b, a)
        const s = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)))
        const q = [0, 1, 2].map((x) => a[x as 0] + s * ab[x as 0]) as Vec3
        return Math.hypot(...sub(p, q)) < 1.2 * Math.max(R, widestAt(b))
      })
    // each terminal with its tubes, and its widest tube's radius and direction
    const terminals = position.length / 3
    const ends = Array.from({ length: terminals }, (_, t) => {
      const at = point(position, t)
      const own = Array.from({ length: (first[t + 1] ?? 0) - (first[t] ?? 0) }, (_, i) => {
        const j = (first[t] ?? 0) + i
        const other: Vec3 = [tubes[4 * j] ?? NaN, tubes[4 * j + 1] ?? NaN, tubes[4 * j + 2] ?? NaN]
        return { other, r: tubes[4 * j + 3] ?? 0 }
      }).sort((a, b) => b.r - a.r)
      const widestTube = own[0]
      return {
        t,
        at,
        own,
        r: widestTube?.r ?? 0,
        axis: widestTube ? unit(sub(widestTube.other, at)) : ([0, 0, 1] as Vec3),
      }
    })
      // with a tube, not upright (an orbit's pitch stays short of it), inside no other tube
      .filter(({ at, r, axis }) => r > 0 && Math.abs(axis[2]) < 0.9 && !inside(at))
      .sort((a, b) => b.r - a.r)
    /** Where the ray from terminal `e` along `u` leaves the last of its tubes. */
    const out = (e: (typeof ends)[number], u: Vec3) =>
      Math.max(...e.own.map(({ other, r }) => leaves(e.at, u, other, r)))
    // the terminal of the widest tube (a root, where a few meet), its tube 40 px or more across:
    // from the side, from the side of the tube's other end (where the tube's body is between the
    // eye and the terminal), and facing the end
    const widest = ends[0]
    if (!widest) throw new Error('no terminal ends a tube')
    const { at, r, axis } = widest
    const across = unit([axis[1], -axis[0], 0])
    const near60 = 60 * r
    await page.evaluate((o) => window.geometry.look(o), from(at, across, near60))
    expect(await dotShown('side'), 'seen from the side').toBe(true)
    await page.evaluate((o) => window.geometry.look(o), from(at, mix(axis, across, 1, 1), near60))
    expect(await dotShown('behind'), 'seen from the side of its tube').toBe(true)
    await page.evaluate(
      (o) => window.geometry.look(o),
      from(at, mix(axis, across, -1, 0.2), near60),
    )
    expect(await dotShown('end'), 'seen facing its end').toBe(true)
    // lines: no tube to come out of, the dot at its point
    await style(page, 'lines')
    expect(await dotShown('lines'), 'seen as lines').toBe(true)
    await style(page, 'tubes')
    // behind another tube: a terminal and the middle of a segment of another tree between it and
    // the eye, well clear of the terminal's own tube; the widest such
    let behind: { t: number; at: Vec3; u: Vec3; distance: number; tree: number } | undefined
    let widestBefore = 0
    for (const e of ends) {
      for (let k = 0; k < radius.length; k++) {
        const R = radius[k] ?? 0
        if ((tree[k] ?? -1) === terminalTree[e.t] || R <= widestBefore) continue
        const [a, b] = [point(start, k), point(end, k)]
        const ab = sub(b, a)
        const s = dot(sub(e.at, a), ab) / dot(ab, ab)
        if (s < 0.2 || s > 0.8) continue
        const q = [0, 1, 2].map((x) => a[x as 0] + s * ab[x as 0]) as Vec3
        const gap = Math.hypot(...sub(q, e.at))
        const u = unit(sub(q, e.at))
        if (gap - R < 2 * (out(e, u) + e.r)) continue
        widestBefore = R
        behind = {
          t: e.t,
          at: e.at,
          u,
          distance: gap + R + Math.max(60 * e.r, 2 * R),
          tree: tree[k] ?? -1,
        }
      }
    }
    if (!behind) throw new Error('no terminal of the store lies behind another tube')
    await page.evaluate((o) => window.geometry.look(o), from(behind.at, behind.u, behind.distance))
    expect(await dotShown('hidden'), 'behind another tube').toBe(false)
    // the dot is there: shown with that tube's tree hidden
    const front = names[behind.tree] ?? ''
    await trees(
      page,
      names.filter((name) => name !== front),
    )
    expect(await dotShown('unhidden'), 'with the tube in front hidden').toBe(true)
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

  test('a hidden tree hides its terminals, all hidden leave the hull alone', async ({ page }) => {
    const { trees: names } = await open(page)
    await style(page, 'off')
    await terminals(page, 'off')
    const hullAlone = await shot(page)
    expect(drawn(hullAlone)).toBeGreaterThan(0)
    await terminals(page, 'neutral')
    const { tree } = await page.evaluate(() => window.geometry.terminalsOf())
    await trees(page, names.slice(1))
    expect((await stats(page)).points).toBe(tree.filter((t) => t !== 0).length)
    expect((await stats(page)).points).toBeLessThan(44)
    await style(page, 'tubes')
    await trees(page, [])
    expect(await stats(page)).toMatchObject({ segments: 0, points: 0 })
    expect((await shot(page)).data.equals(hullAlone.data)).toBe(true)
    await style(page, 'lines')
    expect(await stats(page)).toMatchObject({ segments: 0, points: 0 })
    expect((await shot(page)).data.equals(hullAlone.data)).toBe(true)
  })
})

test.describe('the geometry renderer at a pixel ratio of 2', () => {
  test.use({ viewport: { width: 800, height: 700 }, deviceScaleFactor: 2 })

  test('a terminal is a dot of 12 device px in a ring of 2', async ({ page }) => {
    await open(page)
    await style(page, 'off')
    await hull(page, false)
    const { neutral, ring } = await palette(page)
    const { at } = await terminalPx(page)
    const png = await shot(page)
    expect(png.width).toBe(1600)
    const lone = alone(at, 10)
    expect(lone.length).toBeGreaterThan(0)
    for (const [x, y] of lone) {
      // device px: a disc 6 px in radius, its colour within 4 px (16 pi px, 50.3) and a ring 2 px
      // wide (20 pi px, 62.8)
      const shares = dotShares(png, [2 * x, 2 * y], neutral, ring, 8)
      const [fill, band] = [16 * Math.PI, 20 * Math.PI]
      expect(Math.abs(shares.fill - fill), `the fill of the dot at ${String([x, y])}`).toBeLessThan(
        5,
      )
      expect(Math.abs(shares.ring - band), `the ring of the dot at ${String([x, y])}`).toBeLessThan(
        6,
      )
    }
  })
})
