// The points of the 3D view: a geometry's terminals as round dots of a fixed size on the screen
// (`DOT_CSS_PX` CSS px across, whatever their distance, in device px as the screen's pixel ratio
// makes them), each in its colour within a ring of `RING_CSS_PX` in that colour darkened
// (`RING_SHADE`), so that a dot shows on a tube of its own colour, depth tested among the tubes and
// lines (shaders/points.wgsl). Each of a tree (its index in the vessels' trees, a mask of those
// shown as the tubes read it) or of none (shown whatever the trees). A terminal is a node of its
// tree, inside the rounded ends of the tubes which meet there: while the tubes are drawn, its dot
// is drawn along its ray where the ray leaves the last of them (`PointTubes`), so that its own
// tubes never hide it, at any zoom and from any side, and what lies in front of them does. Their
// positions are kept relative to the view's centre, as the tubes are, 12 bytes each, their trees 4
// bytes each, and their colours as given, 4 bytes each (new colours of the same points write the
// colours alone); their tubes 16 bytes each, and 4 bytes per point where they start.
import { bindGroupLayout, pipelineLayout, renderPipeline, shaderModule } from '../gpu/compiled'
import { SAMPLES } from '../gpu/device'
import { PREMULTIPLIED } from '../gpu/mesh-pass'
import { NEUTRAL } from '../ui/geometry-colour'
import shader from './shaders/points.wgsl?raw'
import { DEPTH_FORMAT } from './surface-pass'

/** The vertices of a dot: a strip over the polygon of 12 sides (shaders/points.wgsl `SIDES`). */
const POINT_VERTICES = 12

/** The diameter of a dot, CSS px (times the pixel ratio: device px). */
export const DOT_CSS_PX = 6

/** The width of a dot's ring, CSS px (times the pixel ratio: device px). */
export const RING_CSS_PX = 1

/** The ring's colour: the dot's, each of red, green and blue times this. */
export const RING_SHADE = 0.6

/** The tree of a point of none: shown whatever the trees shown. */
export const NO_TREE = 0xffffffff

/**
 * The tubes which end at each point: those of point k are `first[k]` to `first[k + 1] - 1` of
 * `tubes` (`[T, 4]`: the tube's other end, um, and its radius).
 */
export interface PointTubes {
  /** `[P + 1]`. */
  first: Uint32Array
  tubes: Float64Array
}

/** The bytes of the uniforms of shaders/points.wgsl (`Frame`). */
const UNIFORM_BYTES = 112

export class PointPass {
  private readonly pipeline: GPURenderPipeline
  private readonly layout: GPUBindGroupLayout
  private readonly uniforms: GPUBuffer
  private points:
    | {
        position: GPUBuffer
        colour: GPUBuffer
        tree: GPUBuffer
        first: GPUBuffer
        tubes: GPUBuffer
        group: GPUBindGroup
        count: number
        of: Float64Array
        trees: Uint32Array | undefined
        ends: PointTubes | undefined
        centre: number[]
      }
    | undefined

  /** Dots into targets of `format` (`SAMPLES` samples, a `DEPTH_FORMAT` depth). */
  constructor(
    private readonly device: GPUDevice,
    format: GPUTextureFormat,
  ) {
    const module = shaderModule(device, { label: 'points', code: shader })
    const vertex = GPUShaderStage.VERTEX
    this.layout = bindGroupLayout(device, {
      label: 'points',
      entries: [
        {
          binding: 0,
          visibility: vertex | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        { binding: 1, visibility: vertex, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: vertex, buffer: { type: 'read-only-storage' } },
      ],
    })
    this.pipeline = renderPipeline(device, {
      label: 'points',
      layout: pipelineLayout(device, { bindGroupLayouts: [this.layout] }),
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 12,
            stepMode: 'instance',
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
          },
          {
            arrayStride: 4,
            stepMode: 'instance',
            attributes: [{ shaderLocation: 1, offset: 0, format: 'unorm8x4' }],
          },
          {
            arrayStride: 4,
            stepMode: 'instance',
            attributes: [{ shaderLocation: 2, offset: 0, format: 'uint32' }],
          },
        ],
      },
      fragment: { module, entryPoint: 'fs', targets: [{ format, blend: PREMULTIPLIED }] },
      primitive: { topology: 'triangle-strip' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    })
    this.uniforms = device.createBuffer({
      label: 'points',
      size: UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
  }

  /** The points put on the device (of every tree). */
  get count(): number {
    return this.points?.count ?? 0
  }

  /**
   * The points `position` (`[P, 3]` um; none: no points) relative to `centre`, each in its colour
   * of `colours` (RGBA8 sRGB, red the low byte; none: `NEUTRAL`), the tubes of `ends` ending at
   * each (none: no tubes), each of its tree of `trees` (none: of none, `NO_TREE`). The same
   * points, trees and tubes about the same centre: only the colours are written.
   */
  set(
    position: Float64Array | undefined,
    colours: Uint32Array | undefined,
    centre: readonly number[],
    ends?: PointTubes,
    trees?: Uint32Array,
  ): void {
    const n = position ? Math.floor(position.length / 3) : 0
    if (colours && colours.length !== n) {
      throw new Error(`${String(colours.length)} colours for ${String(n)} points`)
    }
    if (trees && trees.length !== n) {
      throw new Error(`${String(trees.length)} trees for ${String(n)} points`)
    }
    if (ends && ends.first.length !== n + 1) {
      throw new Error(`the tubes of ${String(ends.first.length - 1)} points for ${String(n)}`)
    }
    const rgba = colours ?? new Uint32Array(n).fill(NEUTRAL)
    const now = this.points
    if (
      now &&
      now.of === position &&
      now.trees === trees &&
      now.ends === ends &&
      now.centre.every((c, k) => c === centre[k])
    ) {
      this.device.queue.writeBuffer(now.colour, 0, rgba as Uint32Array<ArrayBuffer>)
      return
    }
    this.drop()
    if (!position || n === 0) return
    const [cx = 0, cy = 0, cz = 0] = centre
    const xyz = new Float32Array(3 * n)
    for (let k = 0; k < n; k++) {
      xyz[3 * k] = (position[3 * k] ?? 0) - cx
      xyz[3 * k + 1] = (position[3 * k + 1] ?? 0) - cy
      xyz[3 * k + 2] = (position[3 * k + 2] ?? 0) - cz
    }
    // the tubes' other ends relative to the centre too; none: each point's tubes from 0 to 0
    const first = ends?.first ?? new Uint32Array(n + 1)
    const tubes = new Float32Array(Math.max(ends?.tubes.length ?? 0, 4))
    if (ends) {
      for (let j = 0; j < ends.tubes.length / 4; j++) {
        tubes[4 * j] = (ends.tubes[4 * j] ?? 0) - cx
        tubes[4 * j + 1] = (ends.tubes[4 * j + 1] ?? 0) - cy
        tubes[4 * j + 2] = (ends.tubes[4 * j + 2] ?? 0) - cz
        tubes[4 * j + 3] = ends.tubes[4 * j + 3] ?? 0
      }
    }
    const buffer = (label: string, data: Float32Array | Uint32Array, usage: number) => {
      const b = this.device.createBuffer({
        label,
        size: data.byteLength,
        usage: usage | GPUBufferUsage.COPY_DST,
      })
      this.device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>)
      return b
    }
    const firstBuffer = buffer('point tube starts', first, GPUBufferUsage.STORAGE)
    const tubesBuffer = buffer('point tubes', tubes, GPUBufferUsage.STORAGE)
    this.points = {
      position: buffer('point positions', xyz, GPUBufferUsage.VERTEX),
      colour: buffer('point colours', rgba, GPUBufferUsage.VERTEX),
      tree: buffer('point trees', trees ?? new Uint32Array(n).fill(NO_TREE), GPUBufferUsage.VERTEX),
      first: firstBuffer,
      tubes: tubesBuffer,
      group: this.device.createBindGroup({
        label: 'points',
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.uniforms } },
          { binding: 1, resource: { buffer: firstBuffer } },
          { binding: 2, resource: { buffer: tubesBuffer } },
        ],
      }),
      count: n,
      of: position,
      trees,
      ends,
      centre: [...centre],
    }
  }

  /**
   * Draws the points of the trees `mask` shows (vessel-pass.ts `treeMask`) and those of none into
   * `pass` (`SAMPLES` samples, a `DEPTH_FORMAT` depth), depth tested: `viewProj` takes them
   * (relative to the centre) to clip space, `viewport` the target in device px, `ratio` device px
   * per CSS px; `eye` the eye (relative to the centre), `spread` the um per device px at 1 um from
   * it; `lifted`: the tubes are drawn, each point where its ray to the eye leaves its tubes.
   */
  draw(
    pass: GPURenderPassEncoder,
    viewProj: Float32Array,
    viewport: readonly [number, number],
    ratio: number,
    eye: readonly [number, number, number],
    spread: number,
    lifted: boolean,
    mask: number,
  ): void {
    const points = this.points
    if (!points) return
    const frame = new ArrayBuffer(UNIFORM_BYTES)
    const f32 = new Float32Array(frame)
    f32.set(viewProj)
    f32.set(viewport, 16)
    f32[18] = DOT_CSS_PX * ratio
    f32[19] = lifted ? 1 : 0
    f32.set(eye, 20)
    f32[23] = spread
    f32[24] = RING_CSS_PX * ratio
    f32[25] = RING_SHADE
    new Uint32Array(frame)[26] = mask
    this.device.queue.writeBuffer(this.uniforms, 0, frame)
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, points.group)
    pass.setVertexBuffer(0, points.position)
    pass.setVertexBuffer(1, points.colour)
    pass.setVertexBuffer(2, points.tree)
    pass.draw(POINT_VERTICES, points.count)
  }

  /** The points' buffers given back. */
  private drop(): void {
    this.points?.position.destroy()
    this.points?.colour.destroy()
    this.points?.tree.destroy()
    this.points?.first.destroy()
    this.points?.tubes.destroy()
    this.points = undefined
  }

  destroy(): void {
    this.drop()
    this.uniforms.destroy()
  }
}
