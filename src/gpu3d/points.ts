// The points of the 3D view: a geometry's terminals as dots of a fixed size on the screen
// (`DOT_PX` device px square, whatever their distance), each in its colour, depth tested among
// the tubes and lines (shaders/points.wgsl). Their positions are kept relative to the view's centre,
// as the tubes are, 12 bytes each, and their colours as given, 4 bytes each: new colours of the
// same points write the colours alone.
import { bindGroupLayout, pipelineLayout, renderPipeline, shaderModule } from '../gpu/compiled'
import { SAMPLES } from '../gpu/device'
import { PREMULTIPLIED } from '../gpu/mesh-pass'
import { packed } from '../../voxel/gpu/vessel-pass'
import shader from './shaders/points.wgsl?raw'
import { DEPTH_FORMAT } from './surface-pass'

/** The side of a dot, device px. */
export const DOT_PX = 4

/** The colour of a point given none: a light grey (geometry-colour.ts's terminals without a tree). */
export const NEUTRAL = packed(0xe6, 0xe6, 0xe6)

/** The bytes of the uniforms of shaders/points.wgsl (`Frame`). */
const UNIFORM_BYTES = 80

export class PointPass {
  private readonly pipeline: GPURenderPipeline
  private readonly uniforms: GPUBuffer
  private readonly group: GPUBindGroup
  private points:
    | { position: GPUBuffer; colour: GPUBuffer; count: number; of: Float64Array; centre: number[] }
    | undefined

  /** Dots into targets of `format` (`SAMPLES` samples, a `DEPTH_FORMAT` depth). */
  constructor(
    private readonly device: GPUDevice,
    format: GPUTextureFormat,
  ) {
    const module = shaderModule(device, { label: 'points', code: shader })
    const layout = bindGroupLayout(device, {
      label: 'points',
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    })
    this.pipeline = renderPipeline(device, {
      label: 'points',
      layout: pipelineLayout(device, { bindGroupLayouts: [layout] }),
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
    this.group = device.createBindGroup({
      label: 'points',
      layout,
      entries: [{ binding: 0, resource: { buffer: this.uniforms } }],
    })
  }

  /** The points drawn. */
  get count(): number {
    return this.points?.count ?? 0
  }

  /**
   * The points `position` (`[P, 3]` um; none: no points) relative to `centre`, each in its colour
   * of `colours` (RGBA8 sRGB, red the low byte; none: `NEUTRAL`). The same points about the same
   * centre: only the colours are written.
   */
  set(
    position: Float64Array | undefined,
    colours: Uint32Array | undefined,
    centre: readonly number[],
  ): void {
    const n = position ? Math.floor(position.length / 3) : 0
    if (colours && colours.length !== n) {
      throw new Error(`${String(colours.length)} colours for ${String(n)} points`)
    }
    const rgba = colours ?? new Uint32Array(n).fill(NEUTRAL)
    const now = this.points
    if (now && now.of === position && now.centre.every((c, k) => c === centre[k])) {
      this.device.queue.writeBuffer(now.colour, 0, rgba as Uint32Array<ArrayBuffer>)
      return
    }
    this.drop()
    if (!position || n === 0) return
    const xyz = new Float32Array(3 * n)
    for (let k = 0; k < 3 * n; k++) xyz[k] = (position[k] ?? 0) - (centre[k % 3] ?? 0)
    const buffer = (label: string, data: Float32Array | Uint32Array) => {
      const b = this.device.createBuffer({
        label,
        size: data.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      })
      this.device.queue.writeBuffer(b, 0, data as Float32Array<ArrayBuffer>)
      return b
    }
    this.points = {
      position: buffer('point positions', xyz),
      colour: buffer('point colours', rgba),
      count: n,
      of: position,
      centre: [...centre],
    }
  }

  /**
   * Draws the points into `pass` (`SAMPLES` samples, a `DEPTH_FORMAT` depth), depth tested:
   * `viewProj` takes them (relative to the centre) to clip space, `viewport` the target in device
   * px.
   */
  draw(
    pass: GPURenderPassEncoder,
    viewProj: Float32Array,
    viewport: readonly [number, number],
  ): void {
    const points = this.points
    if (!points) return
    const frame = new Float32Array(UNIFORM_BYTES / 4)
    frame.set(viewProj)
    frame.set(viewport, 16)
    frame[18] = DOT_PX
    this.device.queue.writeBuffer(this.uniforms, 0, frame)
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group)
    pass.setVertexBuffer(0, points.position)
    pass.setVertexBuffer(1, points.colour)
    pass.draw(4, points.count)
  }

  /** The points' buffers given back. */
  private drop(): void {
    this.points?.position.destroy()
    this.points?.colour.destroy()
    this.points = undefined
  }

  destroy(): void {
    this.drop()
    this.uniforms.destroy()
  }
}
