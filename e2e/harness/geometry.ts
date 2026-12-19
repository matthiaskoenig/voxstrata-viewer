// The page of the geometry renderer's end-to-end tests: a geometry/1 store opened and drawn by
// `createGeometryRenderer` (its vessel trees, terminals and hull, no mesh), driven by the tests
// through `window.geometry`. The colours are made as the view makes them (geometry-colour.ts).
import type { ColormapName } from '../../src/gpu/colormap'
import {
  createGeometryRenderer,
  HULL_GREY,
  terminalTubes,
  type GeometryRenderer,
  type GeometryStyle,
} from '../../src/gpu3d/geometry-renderer'
import { defaultOrbit, projMatrix, viewMatrix, type Orbit, type Vec3 } from '../../src/gpu3d/orbit'
import { RING_SHADE } from '../../src/gpu3d/points'
import { treeColour } from '../../src/gpu3d/tubes'
import type { Box3 } from '../../src/slice/plane'
import { openGeometrySource } from '../../src/source/geometry'
import type { GeometrySource } from '../../src/source/types'
import { edgeColours, NEUTRAL, pointColours } from '../../src/ui/geometry-colour'

/** What the tests call. */
export interface GeometryHarness {
  /**
   * Opens the store at `url` and draws it whole: its trees by tree, its terminals (in the neutral
   * colour, each of its tree), its hull, seen framed on the hull; its box and hull.
   */
  open(url: string): Promise<{ box: Box3; hull: Box3 | undefined; trees: string[] }>
  /** The style of the trees, then draws. */
  style(style: GeometryStyle): Promise<void>
  /**
   * The trees coloured by the quantity `key` of their edges over `range` through `colormap`
   * (none: by tree), then draws.
   */
  colour(key: string | undefined, colormap: ColormapName, range: [number, number]): Promise<void>
  /** The values of the quantity `key`. */
  values(key: string): Promise<number[]>
  /** The store's terminals: their positions (um, xyz each) and the index of each one's tree. */
  terminalsOf(): { position: number[]; tree: number[] }
  /**
   * The store's segments (um, xyz each), their radii and trees; the tubes which end at each
   * terminal (`terminalTubes`: those of terminal k from `first[k]` to `first[k + 1] - 1` of
   * `tubes`, each its other end and its radius).
   */
  vesselsOf(): {
    start: number[]
    end: number[]
    radius: number[]
    tree: number[]
    first: number[]
    tubes: number[]
  }
  /** The trees shown, then draws. */
  trees(shown: string[]): Promise<void>
  /**
   * The terminals shown (`neutral`: in the neutral colour; `tree`: by tree), each of its tree, or
   * not, then draws.
   */
  terminals(how: 'off' | 'neutral' | 'tree'): Promise<void>
  /** The hull shown or not, then draws. */
  hull(on: boolean): Promise<void>
  /** The camera, then draws. */
  look(orbit: Orbit): Promise<void>
  /** The camera now. */
  orbit(): Orbit
  /**
   * The colours the renderer draws, sRGB bytes: each tree's (by its name), the terminals' without
   * colours of their own and their rings', the hull's.
   */
  palette(): {
    trees: Record<string, number[]>
    neutral: number[]
    ring: number[]
    hull: number[]
  }
  /** The renderer's stats of its last frame. */
  stats(): { frameMs: number; segments: number; points: number }
  /** The CSS px of the canvas where each point (um) is drawn. */
  toPx(points: Vec3[]): [number, number][]
  /** The page background: `sentinel` for the pixel checks, `neutral` for the screenshots. */
  background(kind: 'sentinel' | 'neutral'): void
}

declare global {
  interface Window {
    geometry: GeometryHarness
  }
}

const element = document.querySelector<HTMLCanvasElement>('#geometry')
if (!element) throw new Error('the harness has no canvas')
const canvas: HTMLCanvasElement = element
let renderer: GeometryRenderer | undefined
let source: GeometrySource | undefined
let camera: Orbit | undefined

function ready(): { renderer: GeometryRenderer; source: GeometrySource } {
  if (!renderer || !source) throw new Error('open a store first')
  return { renderer, source }
}

window.geometry = {
  async open(url) {
    source = await openGeometrySource(url)
    renderer ??= await createGeometryRenderer(canvas)
    renderer.setBox(source.box)
    renderer.setVessels(source.vessels, undefined)
    renderer.setTerminals(source.terminals?.position, undefined, source.terminals?.tree)
    renderer.setHull(source.hull)
    camera = defaultOrbit(source.hull ?? source.box, canvas.clientWidth / canvas.clientHeight)
    renderer.setOrbit(camera)
    await renderer.draw()
    return { box: source.box, hull: source.hull, trees: [...(source.vessels?.trees ?? [])] }
  },
  async style(style) {
    const { renderer } = ready()
    renderer.setStyle(style)
    await renderer.draw()
  },
  async colour(key, colormap, range) {
    const { renderer, source } = ready()
    const vessels = source.vessels
    if (!vessels) throw new Error('the store has no vessels')
    const values = key === undefined ? undefined : await source.values(key)
    renderer.setVessels(vessels, edgeColours(vessels, values, range, false, colormap))
    await renderer.draw()
  },
  async values(key) {
    return Array.from(await ready().source.values(key))
  },
  terminalsOf() {
    const terminals = ready().source.terminals
    return {
      position: Array.from(terminals?.position ?? []),
      tree: Array.from(terminals?.tree ?? []),
    }
  },
  vesselsOf() {
    const { source } = ready()
    const v = source.vessels
    const position = source.terminals?.position
    const ends = v && position ? terminalTubes(position, v) : undefined
    return {
      start: Array.from(v?.start ?? []),
      end: Array.from(v?.end ?? []),
      radius: Array.from(v?.radius ?? []),
      tree: Array.from(v?.tree ?? []),
      first: Array.from(ends?.first ?? []),
      tubes: Array.from(ends?.tubes ?? []),
    }
  },
  async trees(shown) {
    const { renderer } = ready()
    renderer.setTrees(shown)
    await renderer.draw()
  },
  async terminals(how) {
    const { renderer, source } = ready()
    const terminals = source.terminals
    const trees = source.vessels?.trees ?? []
    const colours =
      how === 'tree' && terminals
        ? pointColours(terminals.tree, trees, undefined, [0, 1], false, 'viridis')
        : undefined
    renderer.setTerminals(how === 'off' ? undefined : terminals?.position, colours, terminals?.tree)
    await renderer.draw()
  },
  async hull(on) {
    const { renderer, source } = ready()
    renderer.setHull(on ? source.hull : undefined)
    await renderer.draw()
  },
  async look(orbit) {
    const { renderer } = ready()
    camera = orbit
    renderer.setOrbit(orbit)
    await renderer.draw()
  },
  orbit() {
    if (!camera) throw new Error('open a store first')
    return camera
  },
  palette() {
    const trees = ready().source.vessels?.trees ?? []
    const rgb = (c: number) => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255]
    return {
      trees: Object.fromEntries(trees.map((name) => [name, [...treeColour(name, trees)]])),
      neutral: rgb(NEUTRAL),
      ring: rgb(NEUTRAL).map((c) => Math.round(c * RING_SHADE)),
      hull: rgb(HULL_GREY),
    }
  },
  stats() {
    return ready().renderer.stats()
  },
  toPx(points) {
    const { source } = ready()
    if (!camera) throw new Error('open a store first')
    const o = camera
    const viewM = viewMatrix(o)
    const proj = projMatrix(o, canvas.clientWidth / canvas.clientHeight, source.box)
    const at = (m: Float32Array, k: number) => m[k] ?? 0
    const mul = (m: Float32Array, v: readonly number[]) =>
      [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((s, c) => s + at(m, 4 * c + r) * (v[c] ?? 0), 0))
    return points.map((p) => {
      const [x = 0, y = 0, , w = 1] = mul(proj, mul(viewM, [...p, 1]))
      return [((x / w + 1) / 2) * canvas.clientWidth, ((1 - y / w) / 2) * canvas.clientHeight]
    })
  },
  background(kind) {
    document.documentElement.dataset.background = kind
  },
}
