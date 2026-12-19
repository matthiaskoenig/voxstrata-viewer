// The timing of the cube trees in the geometry view (local only: `npm run e2e:perf`, as
// vessels.perf.ts; on SwiftShader the numbers are printed and not gated): the sets cube-quad-10000
// (80,004 segments) and cube-quad-100000 (800,004 segments in 4 trees, 400,004 terminals), each
// opened in the app's page as lines and as tubes, with their terminals by tree (`terminals=1`: they
// start off above 10,000) and the hull. Per set and style: the open time, from the page's
// navigation to the GPU having done the first frame, and of it the page's own start (to the store's
// first request), the fetches (from the first request to the last response, the arrays decoded as
// they come), what follows them before the first frame (the trees made of the arrays) and the first
// frame (its buffers put on the device, then drawn); the bytes fetched. Then a turn by the arrow
// key, 60 frames after 10 which warm it up, each timed from the start of its work to the GPU having
// done it (geometry-renderer.ts `geometryStats`), the median: a step per animation frame (as
// vessels.perf.ts: a frame longer than the animation frame waits behind those before it, which the
// frame loop does not hold back), and paced, a step once the GPU has done the frame before (the
// frame's own cost). The gate: the 100000 set in its start style (`startStyle` of the default
// segment budget) at most 33 ms a frame (30 frames per second) on the machine's GPU, of the turn a
// step per animation frame. The sets are those of voxstrata's examples
// (`scripts/examples/cube_trees.sh`), in the folder `VOXSTRATA_PERF_CUBE_TREES` names
// (`cube-quad-<n>/geometry.zarr`); without it the tests are skipped. Each turn measured on a GPU
// the other processes leave alone (gpu-share.ts).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { serve, type Served } from '../scripts/serve'
import { launchChromium } from './gpu-browser'
import { gateMessage, QuietGpu, type Measured } from './gpu-share'

const FRAMES = 60
const WARM = 10
const TURN_GATE_MS = 33
const GATED_SET = 100_000
const SETS = [10_000, GATED_SET] as const
const STYLES = ['lines', 'tubes'] as const
const ENV = 'VOXSTRATA_PERF_CUBE_TREES'
const SETS_DIR = process.env[ENV] ?? ''

let server: Served | undefined

test.beforeAll(async () => {
  if (SETS_DIR === '') return
  server = await serve(SETS_DIR)
})

test.afterAll(async () => {
  await server?.close()
})

/** The median and the 95th percentile of `times`, ms, as text. */
function summary(times: number[]): { median: number; text: string } {
  const sorted = [...times].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))] ?? NaN
  const median = at(0.5)
  return {
    median,
    text: `median ${median.toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms (${String(times.length)})`,
  }
}

/** What the open took, ms from the page's navigation, and the bytes fetched of the store. */
interface Opened {
  /** the store's first request started */
  firstRequest: number
  /** the last response of the store's reads ended */
  lastResponse: number
  /** the first frame started, its buffers were put on the device, and the GPU had done it */
  frameStart: number
  syncMs: number
  frameDone: number
  segments: number
  requests: number
}

/** The first frame and the store's requests of the page just opened on `store`. */
async function opened(page: Page, store: string): Promise<Opened> {
  return page.evaluate(async (prefix) => {
    const path = '/src/gpu3d/geometry-renderer.ts'
    const module = (await import(path)) as typeof import('../src/gpu3d/geometry-renderer')
    const stats = module.geometryStats()
    const ms = stats.frameMs[0]
    const sync = stats.syncMs[0]
    const done = stats.doneAt[0]
    if (ms === undefined || sync === undefined || done === undefined) throw new Error('no frame')
    const reads = performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.startsWith(prefix))
    if (reads.length === 0) throw new Error(`no request of ${prefix}`)
    return {
      firstRequest: Math.min(...reads.map((r) => r.startTime)),
      lastResponse: Math.max(...reads.map((r) => r.startTime + r.duration)),
      frameStart: done - ms,
      syncMs: sync,
      frameDone: done,
      segments: stats.segments,
      requests: reads.length,
    }
  }, store)
}

/** The style the view starts `segments` in where no style is given: the default budget's. */
async function startStyleOf(page: Page, segments: number): Promise<string> {
  return page.evaluate(async (n) => {
    const path = '/src/ui/geometry-view.ts'
    const module = (await import(path)) as typeof import('../src/ui/geometry-view')
    return module.startStyle(n, module.SEGMENT_BUDGET)
  }, segments)
}

/**
 * Turns the geometry's canvas by the arrow key, a step per animation frame (`paced`: a step once
 * the GPU has done the frame of the step before); the frames' times, ms.
 */
async function turn(page: Page, paced: boolean): Promise<number[]> {
  return page.evaluate(
    async ({ count, warm, paced }) => {
      const path = '/src/gpu3d/geometry-renderer.ts'
      const module = (await import(path)) as typeof import('../src/gpu3d/geometry-renderer')
      const root = document.querySelector('voxstrata-viewer')?.shadowRoot ?? document
      const canvas = root.querySelector('.geometry-view canvas')
      if (!canvas) throw new Error('no geometry canvas')
      const frame = () => new Promise<number>((done) => requestAnimationFrame(done))
      const task = () => new Promise((done) => setTimeout(done))
      const steps = async (n: number) => {
        for (let k = 0; k < n; k++) {
          await frame()
          await task()
          canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
          if (paced) {
            await frame()
            await done()
          }
        }
      }
      const done = async (): Promise<number> => {
        const end = performance.now() + 10_000
        let stats = module.geometryStats()
        while (stats.timed < stats.frames && performance.now() < end) {
          await frame()
          stats = module.geometryStats()
        }
        return stats.timed
      }
      await steps(warm)
      const start = await done()
      await steps(count)
      const timed = (await done()) - start
      if (timed < count - 1) throw new Error(`${String(timed)} frames for ${String(count)} steps`)
      const stats = module.geometryStats()
      return stats.frameMs.slice(stats.frameMs.length - timed)
    },
    { count: FRAMES, warm: WARM, paced },
  )
}

const MB = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`

/** The store of set `n` (`cube-quad-<n>/geometry.zarr`) as the test server serves it. */
function storeOf(n: number): string {
  const name = `cube-quad-${String(n)}/geometry.zarr`
  if (!existsSync(join(SETS_DIR, name, 'zarr.json'))) {
    throw new Error(`${ENV}: no store at ${join(SETS_DIR, name)} (no zarr.json)`)
  }
  return `${server?.url ?? ''}${name}`
}

/**
 * Opens set `n` in `style` (with the trees `trees` alone, else all of them) in a page of
 * `browser`, prints its open, and turns it on a quiet GPU (a step per animation frame, then paced),
 * printed: the median frame of the turn a step per animation frame and the turn measured, and the
 * style the view starts the segments drawn in.
 */
async function openAndTurn(
  browser: Browser,
  base: string,
  adapter: string | undefined,
  quiet: QuietGpu,
  n: number,
  style: (typeof STYLES)[number],
  trees?: string,
): Promise<{ median: number; turned: Measured<number[]>; what: string; start: string }> {
  const store = storeOf(n)
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  // the dev server's modules alone fill the default 250 entries of the resource timing
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(100_000)
  })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  let bytes = 0
  page.on('response', (response) => {
    if (response.url().startsWith(store)) {
      bytes += Number(response.headers()['content-length'] ?? 0)
    }
  })
  const shown = trees ? `&trees=${trees}` : ''
  await page.goto(
    `${base}/?result=${encodeURIComponent(store)}&vstyle=${style}&terminals=1${shown}`,
  )
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-drawn', 'geometry:tree', { timeout: 300_000 })
  await expect(viewer).toHaveAttribute('data-busy', 'false', { timeout: 60_000 })
  const o = await opened(page, store)
  const what = `cube-quad-${String(n)} ${style}${trees ? ` (trees ${trees})` : ''}`
  console.log(
    `${what} (${String(o.segments)} segments; ${adapter ?? 'no adapter'}): open ` +
      `${o.frameDone.toFixed(0)} ms = page ${o.firstRequest.toFixed(0)} + fetch ` +
      `${(o.lastResponse - o.firstRequest).toFixed(0)} (${String(o.requests)} requests, ` +
      `${MB(bytes)}) + parse ${(o.frameStart - o.lastResponse).toFixed(0)} + first frame ` +
      `${(o.frameDone - o.frameStart).toFixed(0)} (buffers ${o.syncMs.toFixed(0)})`,
  )
  const turned = await quiet.measure(() => turn(page, false))
  const { median, text } = summary(turned.value)
  console.log(`turning ${what} (${adapter ?? 'no adapter'}): ${text}; ${turned.others}`)
  const paced = await quiet.measure(() => turn(page, true))
  console.log(`paced ${what}: ${summary(paced.value).text}; ${paced.others}`)
  const start = await startStyleOf(page, o.segments)
  expect(errors).toEqual([])
  await page.close()
  return { median, turned, what, start }
}

/** Chromium on the GPU (else SwiftShader) for `run`, closed after it; skipped without the sets. */
async function withBrowser(
  base: string,
  run: (
    browser: Browser,
    adapter: string | undefined,
    quiet: QuietGpu,
    hardware: boolean,
  ) => Promise<void>,
): Promise<void> {
  test.skip(SETS_DIR === '', `no sets: ${ENV} names none (voxstrata's cube_trees.sh makes them)`)
  test.setTimeout(900_000)
  const { browser, adapter, hardware } = await launchChromium(`${base}/e2e/harness/geometry.html`)
  try {
    await run(browser, adapter, new QuietGpu(hardware), hardware)
  } finally {
    await browser.close()
  }
}

for (const set of SETS) {
  test(`the cube trees of ${String(set)} open and turn in lines and tubes`, async ({ baseURL }) => {
    await withBrowser(baseURL ?? '', async (browser, adapter, quiet, hardware) => {
      for (const style of STYLES) {
        const measured = await openAndTurn(browser, baseURL ?? '', adapter, quiet, set, style)
        const { median, turned, what, start } = measured
        if (set === GATED_SET && style === start) {
          if (hardware) expect(median, gateMessage(turned, what)).toBeLessThanOrEqual(TURN_GATE_MS)
          else console.log(`not gated: the ${String(TURN_GATE_MS)} ms are those of a GPU`)
        }
      }
    })
  })
}

// The tubes of other segment counts than the sets', for the segment budget (geometry-view.ts
// `SEGMENT_BUDGET`): the 1000 set whole (8,004 segments), the 10000 set's trees A and B (40,002)
// and A, B and P (60,003), and the 100000 set's tree A (200,001), the tubes of the other trees
// hidden (each a point, no fragments, but its vertices). Printed, not gated.
test('the tubes of fewer segments, for the segment budget', async ({ baseURL }) => {
  await withBrowser(baseURL ?? '', async (browser, adapter, quiet) => {
    for (const [set, trees] of [
      [1_000, undefined],
      [10_000, 'A,B'],
      [10_000, 'A,B,P'],
      [100_000, 'A'],
    ] as const) {
      await openAndTurn(browser, baseURL ?? '', adapter, quiet, set, 'tubes', trees)
    }
  })
})
