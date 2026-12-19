// The renderer of a geometry (a geometry/1 store's vessel trees, their terminals and the hull they
// fill) without a mesh or times: on the device the renderers of the page share, into a canvas of
// its own. One pass per frame into a multisampled target (`SAMPLES`, resolved into the canvas) with
// a depth (`DEPTH_FORMAT`), every draw depth tested: the trees as the 3D view's lit tubes
// (tubes.ts, whole, each segment one band in its colour) or as the voxel view's lines
// (`VesselPass`, each segment in its colour), or not at all; the terminals of the trees shown as
// dots of `DOT_CSS_PX` CSS px in a darker ring (points.ts; while the tubes are drawn, out of the
// tubes which end there: `terminalTubes`, found once per terminals and vessels); the hull's 12
// edges in `HULL_GREY` (a `VesselPass` of its own). The tubes and the dots are drawn relative to
// the box's centre, as the 3D view draws its mesh; the lines in um, through the same camera moved
// there.
//
// What a style draws is put on the device when a frame first draws it, and kept: so a geometry
// shown as lines never makes its tubes. New colours of the same trees write the tubes' colours
// alone. A frame does no work in proportion to the segments: their trees shown are a mask the
// tubes and the dots read, and the lines (which hold only the trees shown) are made again on a
// change of them.
import {
  canvasFormat,
  configure,
  releaseDevice,
  SAMPLES,
  shareDevice,
  watchSize,
  WebGPUUnavailableError,
} from '../gpu/device'
import { FrameLoop } from '../gpu/frame-loop'
import type { Box3 } from '../slice/plane'
import type { Vessels } from '../source/types'
import { multiply } from '../../voxel/gpu/plane'
import {
  ALL_TREES,
  packed,
  pieceColours,
  treeMask,
  treeShown,
  VesselPass,
} from '../../voxel/gpu/vessel-pass'
import { eye, FOV_Y, invertMatrix, projMatrix, viewMatrix, type Orbit, type Vec3 } from './orbit'
import { NO_TREE, PointPass, type PointTubes } from './points'
import { DEPTH_FORMAT } from './surface-pass'
import { TubePass, VesselState, type TubeFrame } from './tubes'

/** How the trees are drawn: as tubes of their radii, as lines, or not. */
export type GeometryStyle = 'tubes' | 'lines' | 'off'

export interface GeometryRenderer {
  /** The geometry's box (um): the camera's depth spans it (and the hull, and the tubes). */
  setBox(box: Box3): void
  setOrbit(o: Orbit): void
  /**
   * The vessel trees (none: no trees), each segment in its colour of `colours` (RGBA8 sRGB, red
   * the low byte, one per segment: geometry-colour.ts `edgeColours`); none: each by its tree.
   */
  setVessels(vessels: Vessels | undefined, colours: Uint32Array | undefined): void
  setStyle(style: GeometryStyle): void
  /** The names of the trees shown (all of them at first). */
  setTrees(shown: readonly string[]): void
  /**
   * The terminals at `position` (`[P, 3]` um; none: no terminals), each in its colour of
   * `colours` (RGBA8 as `setVessels`'; none: all in geometry-colour.ts `NEUTRAL`), each of its
   * tree of `tree` (its index in the vessels' trees: shown while that tree is, as its tubes; none:
   * shown whatever the trees shown).
   */
  setTerminals(
    position: Float64Array | undefined,
    colours: Uint32Array | undefined,
    tree?: Uint32Array,
  ): void
  /** The hull outlined (its 12 edges in `HULL_GREY`); none: no outline. */
  setHull(box: Box3 | undefined): void
  /** A frame with what is set; resolves once the GPU has drawn it. */
  draw(): Promise<void>
  /**
   * The last frame: its time (ms from the start of its work to the GPU having done it), the
   * segments of the trees shown in the style drawn, and the terminals drawn (of the trees shown).
   */
  stats(): { frameMs: number; segments: number; points: number }
  on(event: GeometryRendererEvent, fn: () => void): () => void
  destroy(): void
}

export type GeometryRendererEvent = 'lost' | 'restored' | 'resize'

/** The colour of the hull's edges. */
export const HULL_GREY = packed(0x80, 0x80, 0x80)

/**
 * A geometry renderer of `canvas`, on the device the renderers of the page share; rejects with
 * `WebGPUUnavailableError` without WebGPU.
 */
export async function createGeometryRenderer(canvas: HTMLCanvasElement): Promise<GeometryRenderer> {
  const device = await shareDevice()
  const context = canvas.getContext('webgpu')
  if (!context) {
    releaseDevice()
    throw new WebGPUUnavailableError('the canvas has no webgpu context')
  }
  const renderer = new WebGPUGeometryRenderer(context)
  try {
    renderer.start(device)
    await renderer.watch(canvas)
  } catch (error) {
    renderer.destroy()
    throw error
  }
  return renderer
}

/** The newest frames' times `geometryStats` keeps. */
const FRAME_TIMES = 256

/**
 * What the geometry renderers of the page drew, for the tests and the timing gates: the frames
 * submitted, and of those the GPU has done (`timed`) the newest's times, ms from the start of the
 * frame's work to the GPU having done it (`frameMs`), of that the time to put on the device what
 * the frame draws and was not there (`syncMs`: the buffers of a style first drawn), and when the
 * GPU had done it (`doneAt`, `performance.now()`); the segments of the newest frame done.
 */
const stats = {
  frames: 0,
  timed: 0,
  segments: 0,
  frameMs: [] as number[],
  syncMs: [] as number[],
  doneAt: [] as number[],
}

/** `stats`, as they are now. */
export function geometryStats(): {
  frames: number
  timed: number
  segments: number
  frameMs: number[]
  syncMs: number[]
  doneAt: number[]
} {
  return {
    ...stats,
    frameMs: [...stats.frameMs],
    syncMs: [...stats.syncMs],
    doneAt: [...stats.doneAt],
  }
}

/** A frame of `segments` started at `started` was done by the GPU now; `syncMs` its buffers'. */
function timed(started: number, syncMs: number, segments: number): number {
  const now = performance.now()
  stats.timed++
  stats.segments = segments
  stats.frameMs.push(now - started)
  stats.syncMs.push(syncMs)
  stats.doneAt.push(now)
  if (stats.frameMs.length > FRAME_TIMES) {
    stats.frameMs.shift()
    stats.syncMs.shift()
    stats.doneAt.shift()
  }
  return now - started
}

/** A box which holds everything: the lines are cut by none. */
const EVERYWHERE: Box3 = { min: [-1e30, -1e30, -1e30], max: [1e30, 1e30, 1e30] }

/** What lives on the device, and what of the state it holds. */
interface Gpu {
  device: GPUDevice
  tubes: TubePass
  lines: VesselPass
  hull: VesselPass
  points: PointPass
  attachments: { target: GPUTexture; depth: GPUTexture } | undefined
  /** What the tubes, the lines, the hull and the points were made of (none: not yet). */
  tubesOf: { state: number; centre: Vec3 } | undefined
  linesOf:
    { vessels: Vessels | undefined; colours: Uint32Array | undefined; mask: number } | undefined
  hullOf: { box: Box3 | undefined } | undefined
  pointsOf:
    | {
        position: Float64Array | undefined
        colours: Uint32Array | undefined
        tree: Uint32Array | undefined
        tubes: PointTubes | undefined
        centre: Vec3
      }
    | undefined
}

class WebGPUGeometryRenderer implements GeometryRenderer {
  private gpu: Gpu | undefined
  private box: Box3 = { min: [0, 0, 0], max: [0, 0, 0] }
  private centre: Vec3 = [0, 0, 0]
  private camera: Orbit = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 1 }
  private vessels: Vessels | undefined
  private colours: Uint32Array | undefined
  /** The tubes which end at each terminal, and what they were found of. */
  private ends: { position: Float64Array; vessels: Vessels; tubes: PointTubes } | undefined
  /** The colour of each segment by its tree, for the lines: made once per vessels. */
  private treeColours: { of: Vessels; colours: Uint32Array } | undefined
  private style: GeometryStyle = 'tubes'
  private shown: readonly string[] | undefined
  private terminals: {
    position: Float64Array | undefined
    colours: Uint32Array | undefined
    tree: Uint32Array | undefined
  } = { position: undefined, colours: undefined, tree: undefined }
  /** The terminals of the trees shown, and what they were counted of. */
  private pointsShown:
    | {
        position: Float64Array | undefined
        tree: Uint32Array | undefined
        mask: number
        count: number
      }
    | undefined
  private hull: Box3 | undefined
  /** Device px per CSS px of the canvas. */
  private ratio = 1
  /** The trees as tubes: whole (no box cuts them), their bands the segments' colours. */
  private readonly state = new VesselState()
  /** Counts the changes of the vessels and their colours, which the tubes are made of. */
  private version = 0
  /** The segments of the tubes of the trees shown, and what they were counted of. */
  private tubesShown: { set: VesselState['tubes']; mask: number; count: number } | undefined
  private drawn = { frameMs: 0, segments: 0, points: 0 }
  private readonly listeners: Record<GeometryRendererEvent, Set<() => void>> = {
    lost: new Set(),
    restored: new Set(),
    resize: new Set(),
  }
  private readonly loop = new FrameLoop({
    build: (device) => {
      this.build(device)
    },
    render: () => {
      this.render()
    },
    lost: () => {
      this.gpu = undefined
      this.emit('lost')
    },
    restored: () => {
      this.emit('restored')
    },
  })
  private unwatch: (() => void) | undefined

  constructor(private readonly context: GPUCanvasContext) {
    this.state.setBox(this.box)
    this.state.setWhole(true)
  }

  setBox(box: Box3): void {
    this.box = { min: [...box.min], max: [...box.max] }
    this.centre = [0, 1, 2].map((a) => (box.min[a as 0] + box.max[a as 0]) / 2) as Vec3
  }

  setOrbit(o: Orbit): void {
    this.camera = { ...o, target: [...o.target] }
  }

  setVessels(vessels: Vessels | undefined, colours: Uint32Array | undefined): void {
    if (colours && colours.length !== (vessels?.radius.length ?? 0)) {
      throw new Error(
        `${String(colours.length)} colours for ${String(vessels?.radius.length ?? 0)} segments`,
      )
    }
    if (vessels === this.vessels && colours === this.colours) return
    this.vessels = vessels
    this.colours = colours
    this.version++
  }

  setStyle(style: GeometryStyle): void {
    this.style = style
  }

  setTrees(shown: readonly string[]): void {
    this.shown = [...shown]
  }

  setTerminals(
    position: Float64Array | undefined,
    colours: Uint32Array | undefined,
    tree?: Uint32Array,
  ): void {
    const n = position ? Math.floor(position.length / 3) : 0
    if (colours && colours.length !== n) {
      throw new Error(`${String(colours.length)} colours for ${String(n)} terminals`)
    }
    // no terminals: of no trees
    const trees = position && tree
    if (trees && trees.length !== n) {
      throw new Error(`${String(trees.length)} trees for ${String(n)} terminals`)
    }
    this.terminals = { position, colours, tree: trees }
  }

  setHull(box: Box3 | undefined): void {
    const now = this.hull
    // the same box: kept, so that it is not put on the device again
    const same = (a: Box3, b: Box3) =>
      [0, 1, 2].every((k) => a.min[k as 0] === b.min[k as 0] && a.max[k as 0] === b.max[k as 0])
    if (box && now && same(box, now)) return
    this.hull = box && { min: [...box.min], max: [...box.max] }
  }

  draw(): Promise<void> {
    return this.loop.draw()
  }

  stats(): { frameMs: number; segments: number; points: number } {
    return { ...this.drawn }
  }

  on(event: GeometryRendererEvent, fn: () => void): () => void {
    this.listeners[event].add(fn)
    return () => this.listeners[event].delete(fn)
  }

  destroy(): void {
    if (this.loop.destroyed) return
    this.loop.destroy()
    this.unwatch?.()
    const gpu = this.gpu
    this.gpu = undefined
    this.context.unconfigure()
    if (gpu) destroyGpu(gpu)
    // the device itself is the page's: the last renderer to go destroys it
    releaseDevice()
  }

  /** Builds on `device` and watches for its loss (the frame loop restores a lost one). */
  start(device: GPUDevice): void {
    this.loop.start(device)
  }

  /** Follows the canvas size: its backing store in device px, then a frame. */
  async watch(canvas: HTMLCanvasElement): Promise<void> {
    this.unwatch = await watchSize(canvas, ({ width, deviceWidth }) => {
      this.ratio = width > 0 ? deviceWidth / width : devicePixelRatio
      this.emit('resize')
      void this.draw()
    })
  }

  private emit(event: GeometryRendererEvent): void {
    for (const fn of this.listeners[event]) fn()
  }

  /** The passes on `device`, holding nothing yet: a frame puts on it what it draws. */
  private build(device: GPUDevice): void {
    configure(this.context, device)
    const format = canvasFormat()
    this.gpu = {
      device,
      tubes: new TubePass(device, format, SAMPLES),
      lines: new VesselPass(device, format),
      hull: new VesselPass(device, format),
      points: new PointPass(device, format),
      attachments: undefined,
      tubesOf: undefined,
      linesOf: undefined,
      hullOf: undefined,
      pointsOf: undefined,
    }
  }

  /** The trees shown as a mask (`treeShown`), of the vessels' trees. */
  private mask(): number {
    const trees = this.vessels?.trees ?? []
    return this.shown ? treeMask(this.shown, trees) : ALL_TREES
  }

  /**
   * Puts on the device what this frame draws and is not there yet (or changed): the trees in the
   * style drawn, the hull, the terminals. Returns the segments and the terminals of the trees
   * shown drawn.
   */
  private sync(gpu: Gpu): { segments: number; points: number } {
    const centre = this.centre
    const sameCentre = (c: Vec3 | undefined) => c?.every((v, a) => v === centre[a]) === true
    const mask = this.mask()
    let segments = 0
    if (this.style === 'tubes') {
      const of = gpu.tubesOf
      if (of?.state !== this.version || !sameCentre(of.centre)) {
        this.state.setVessels(this.vessels)
        this.state.setSegmentColours(this.vessels && this.colours)
        gpu.tubes.upload(this.state, centre)
        gpu.tubesOf = { state: this.version, centre }
      }
      this.state.shown = this.shown && [...this.shown]
      segments = this.tubesOfTrees(mask)
    } else if (this.style === 'lines') {
      const vessels = this.vessels
      const colours = this.colours ?? (vessels && this.coloursByTree(vessels))
      const of = gpu.linesOf
      if (!of || of.vessels !== vessels || of.colours !== colours || of.mask !== mask) {
        gpu.lines.set(vessels, colours, mask)
        gpu.linesOf = { vessels, colours, mask }
      }
      segments = gpu.lines.count
    }
    if (gpu.hullOf?.box !== this.hull) {
      gpu.hull.set(this.hull && hullEdges(this.hull), this.hull && HULL_COLOURS)
      gpu.hullOf = { box: this.hull }
    }
    const { position, colours, tree } = this.terminals
    const tubes = position && this.vessels && this.tubesOf(position, this.vessels)
    const points = gpu.pointsOf
    if (
      !points ||
      points.position !== position ||
      points.colours !== colours ||
      points.tree !== tree ||
      points.tubes !== tubes ||
      !sameCentre(points.centre)
    ) {
      gpu.points.set(position, colours, centre, tubes, tree)
      gpu.pointsOf = { position, colours, tree, tubes, centre }
    }
    return { segments, points: this.terminalsOfTrees(mask) }
  }

  /** The terminals of the trees shown: counted again for other terminals or other trees. */
  private terminalsOfTrees(mask: number): number {
    const { position, tree } = this.terminals
    const kept = this.pointsShown
    if (kept && kept.position === position && kept.tree === tree && kept.mask === mask) {
      return kept.count
    }
    const n = position ? Math.floor(position.length / 3) : 0
    let count = n
    if (tree && mask !== ALL_TREES) {
      count = 0
      for (const t of tree) if (t === NO_TREE || treeShown(mask, t)) count++
    }
    this.pointsShown = { position, tree, mask, count }
    return count
  }

  /** The tubes of the trees shown: counted again for other tubes or other trees. */
  private tubesOfTrees(mask: number): number {
    const set = this.state.tubes
    const kept = this.tubesShown
    if (kept && kept.set === set && kept.mask === mask) return kept.count
    let count = 0
    if (set) for (let k = 0; k < set.count; k++) if (treeShown(mask, set.tree[k] ?? 0)) count++
    this.tubesShown = { set, mask, count }
    return count
  }

  /** The tubes which end at each terminal (`terminalTubes`): found once per terminals, vessels. */
  private tubesOf(position: Float64Array, vessels: Vessels): PointTubes {
    const kept = this.ends
    if (kept?.position === position && kept.vessels === vessels) return kept.tubes
    const tubes = terminalTubes(position, vessels)
    this.ends = { position, vessels, tubes }
    return tubes
  }

  /** The colour of each segment of `vessels` by its tree (`pieceColours`, as the tubes'). */
  private coloursByTree(vessels: Vessels): Uint32Array {
    if (this.treeColours?.of !== vessels) {
      this.treeColours = {
        of: vessels,
        colours: pieceColours(vessels, undefined, [0, 1], false, 'viridis'),
      }
    }
    return this.treeColours.colours
  }

  private render(): void {
    const started = performance.now()
    const gpu = this.gpu
    // lost: the waiting requests are served once the device is back and drawn again
    if (!gpu || this.loop.destroyed) return
    const done = this.loop.take()
    const { segments, points } = this.sync(gpu)
    const syncMs = performance.now() - started
    const texture = this.context.getCurrentTexture()
    const { width, height } = texture
    const { target, depth } = attachments(gpu, texture)
    const frame = this.frameOf(width, height)
    const encoder = gpu.device.createCommandEncoder({ label: 'geometry frame' })
    const tubes = this.style === 'tubes'
    if (tubes) gpu.tubes.prepare(frame.tubes, this.state)
    const pass = encoder.beginRenderPass({
      label: 'geometry',
      colorAttachments: [
        {
          view: target.createView(),
          resolveTarget: texture.createView(),
          clearValue: [0, 0, 0, 0],
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    })
    // the opaque tubes first; the dots before the lines, so that a terminal at the end of a line
    // (at the same depth) is a dot
    if (tubes) gpu.tubes.encode(pass)
    // um per device px at 1 um from the eye: the height spans the field of view
    const spread = (2 * Math.tan(FOV_Y / 2)) / height
    gpu.points.draw(
      pass,
      frame.local,
      [width, height],
      this.ratio,
      frame.tubes.eye,
      spread,
      tubes,
      this.mask(),
    )
    if (this.style === 'lines') gpu.lines.draw(pass, frame.world, EVERYWHERE, true)
    gpu.hull.draw(pass, frame.world, EVERYWHERE, true)
    pass.end()
    gpu.device.queue.submit([encoder.finish()])
    stats.frames++
    void this.loop.submitted(gpu.device, done).then((ok) => {
      if (ok) this.drawn = { frameMs: timed(started, syncMs, segments), segments, points }
    })
  }

  /**
   * The matrices of a frame of `width` x `height` device px: world (um) to clip (`world`), and
   * relative to the centre to clip (`local`); the frame of the tubes. The depth spans the box, the
   * hull and the tubes.
   */
  private frameOf(
    width: number,
    height: number,
  ): { world: Float32Array; local: Float32Array; tubes: TubeFrame } {
    const c = this.centre
    const shift = (v: readonly number[]) => [0, 1, 2].map((a) => (v[a] ?? 0) - c[a as 0]) as Vec3
    const kept = this.hull ? union(this.box, this.hull) : this.box
    // the tubes reach their radii past the box
    const reach = this.style === 'tubes' ? this.state.depthBox(kept) : kept
    const depthBox: Box3 = { min: shift(reach.min), max: shift(reach.max) }
    const o: Orbit = { ...this.camera, target: shift(this.camera.target) }
    const local = multiply(projMatrix(o, width / height, depthBox), viewMatrix(o))
    const back = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -c[0], -c[1], -c[2], 1])
    const e = eye(o)
    const toEye = [0, 1, 2].map((a) => (e[a as 0] - o.target[a as 0]) / o.distance) as Vec3
    return {
      world: multiply(local, back),
      local,
      tubes: {
        viewProj: local,
        eye: e,
        toEye,
        box: depthBox,
        clip: undefined,
        lift: 0,
        invViewProj: invertMatrix(local),
        viewport: [width, height],
        capsRedrawn: false,
      },
    }
  }
}

/**
 * The tubes which end at each terminal of `position` (`[P, 3]` um; a terminal is a node of its
 * tree, its end or its root, where one tube or a few meet): the segments of `vessels` of a radius
 * above 0 with an end there, each by its other end and its radius. Their ends there are spheres of
 * their radii (tubes.ts `tubeSet`; a cone's other end may be wider, which the dot leaves out).
 */
export function terminalTubes(position: Float64Array, vessels: Vessels): PointTubes {
  const n = Math.floor(position.length / 3)
  // the terminals by their x (a number key), told apart by their y and z
  const byX = new Map<number, number[]>()
  for (let t = 0; t < n; t++) {
    const x = position[3 * t] ?? NaN
    const list = byX.get(x)
    if (list) list.push(t)
    else byX.set(x, [t])
  }
  const of: number[][] = Array.from({ length: n }, () => [])
  const { start, end, radius } = vessels
  for (let k = 0; k < radius.length; k++) {
    if (!((radius[k] ?? 0) > 0)) continue
    for (const [here, there] of [
      [start, end],
      [end, start],
    ] as const) {
      for (const t of byX.get(here[3 * k] ?? NaN) ?? []) {
        if (position[3 * t + 1] !== here[3 * k + 1] || position[3 * t + 2] !== here[3 * k + 2]) {
          continue
        }
        of[t]?.push(there[3 * k] ?? 0, there[3 * k + 1] ?? 0, there[3 * k + 2] ?? 0, radius[k] ?? 0)
      }
    }
  }
  const first = new Uint32Array(n + 1)
  for (let t = 0; t < n; t++) first[t + 1] = (first[t] ?? 0) + (of[t]?.length ?? 0) / 4
  const tubes = new Float64Array(4 * (first[n] ?? 0))
  of.forEach((list, t) => {
    tubes.set(list, 4 * (first[t] ?? 0))
  })
  return { first, tubes }
}

/** The colours of the hull's 12 edges. */
const HULL_COLOURS = new Uint32Array(12).fill(HULL_GREY)

/** The 12 edges of `box` as segments of one tree (their radius 0: drawn as lines only). */
function hullEdges(box: Box3): Vessels {
  const corner = (k: number): Vec3 =>
    [0, 1, 2].map((a) => ((k >> a) & 1 ? box.max[a as 0] : box.min[a as 0])) as Vec3
  const start: number[] = []
  const end: number[] = []
  for (let k = 0; k < 8; k++) {
    for (let a = 0; a < 3; a++) {
      if ((k >> a) & 1) continue
      start.push(...corner(k))
      end.push(...corner(k | (1 << a)))
    }
  }
  return {
    start: Float64Array.from(start),
    end: Float64Array.from(end),
    radius: new Float64Array(12),
    tree: new Uint32Array(12),
    trees: ['hull'],
  }
}

/** The box of `a` and `b`. */
function union(a: Box3, b: Box3): Box3 {
  return {
    min: [0, 1, 2].map((k) => Math.min(a.min[k as 0], b.min[k as 0])) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(a.max[k as 0], b.max[k as 0])) as Vec3,
  }
}

/** The multisampled colour and depth attachments of frames into `texture`, made at its size. */
function attachments(gpu: Gpu, texture: GPUTexture): { target: GPUTexture; depth: GPUTexture } {
  const old = gpu.attachments
  if (old?.target.width === texture.width && old.target.height === texture.height) return old
  old?.target.destroy()
  old?.depth.destroy()
  const make = (label: string, format: GPUTextureFormat) =>
    gpu.device.createTexture({
      label,
      size: [texture.width, texture.height],
      format,
      sampleCount: SAMPLES,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    })
  gpu.attachments = {
    target: make('geometry target', texture.format),
    depth: make('geometry depth', DEPTH_FORMAT),
  }
  return gpu.attachments
}

function destroyGpu(gpu: Gpu): void {
  gpu.tubes.destroy()
  gpu.lines.destroy()
  gpu.hull.destroy()
  gpu.points.destroy()
  gpu.attachments?.target.destroy()
  gpu.attachments?.depth.destroy()
}
