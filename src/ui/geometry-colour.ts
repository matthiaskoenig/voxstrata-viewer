// The colour of a geometry (a vessel tree store): each edge and each terminal by its tree, or by
// a quantity (a datum of the edges or of the terminals) through the colour map. A value that is
// not finite, or not positive on a log scale, has no place on the map: its edge or terminal keeps
// the colour of its tree (a terminal without a tree, a neutral grey).
import type { ColormapName } from '../gpu/colormap'
import type { Quantity, Vessels } from '../source/types'
import { packed, pieceColours, treeMask, treeShown } from '../../voxel/gpu/vessel-pass'
import type { Parsed } from './view3d'

export type Colouring = { by: 'tree' } | { by: 'quantity'; key: string }

/**
 * The colour of what has neither a tree nor a value on the map (the terminals given no colours):
 * the UI's soft grey, which shows on the light background and on the dark one.
 */
export const NEUTRAL = packed(0x6e, 0x76, 0x81)

/**
 * The colouring of `colour=`: `tree`, or a quantity by its key or its name; absent is `tree`, and
 * so is anything else, said.
 */
export function parseColour(
  text: string | undefined,
  quantities: readonly Quantity[],
): Parsed<Colouring> {
  if (!text || text === 'tree') return { value: { by: 'tree' }, note: '' }
  const q = quantities.find((x) => x.key === text) ?? quantities.find((x) => x.name === text)
  if (q) return { value: { by: 'quantity', key: q.key }, note: '' }
  return {
    value: { by: 'tree' },
    note: `The geometry has no quantity ${text}: it is coloured by tree.`,
  }
}

/** Whether `v` has a place on the colour map of a linear or log scale. */
function usable(v: number, log: boolean): boolean {
  return Number.isFinite(v) && (!log || v > 0)
}

/**
 * The smallest and the largest value of the edges of the `shown` trees that have a place on the
 * map (`values` in the order of `vessels`); undefined where none has.
 */
export function autoRange(
  values: Float64Array,
  vessels: Vessels,
  shown: readonly string[],
  log: boolean,
): [number, number] | undefined {
  const mask = treeMask(shown, vessels.trees)
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? NaN
    if (!usable(v, log) || !treeShown(mask, vessels.tree[i] ?? 0)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return lo <= hi ? [lo, hi] : undefined
}

/** `values` as `pieceColours` takes them: NaN for a value with no place on the map. */
function onMap(values: Float64Array | undefined, log: boolean): Float32Array | undefined {
  if (!values) return undefined
  return Float32Array.from(values, (v) => (usable(v, log) ? v : NaN))
}

/**
 * The colour of each edge, RGBA8 packed (`pieceColours`): by its value over `range` through
 * `colormap`, else by its tree (all of them where there are no `values`).
 */
export function edgeColours(
  vessels: Vessels,
  values: Float64Array | undefined,
  range: [number, number],
  log: boolean,
  colormap: ColormapName,
): Uint32Array {
  return pieceColours(vessels, onMap(values, log), range, log, colormap)
}

/**
 * The colour of each terminal (of `tree`: its index in `trees`; none: the neutral colour), as
 * for the edges: by its value over `range`, else by its tree.
 */
export function pointColours(
  tree: Uint32Array | undefined,
  trees: readonly string[],
  values: Float64Array | undefined,
  range: [number, number],
  log: boolean,
  colormap: ColormapName,
): Uint32Array {
  const n = tree?.length ?? values?.length ?? 0
  const as: Vessels = {
    start: new Float64Array(0),
    end: new Float64Array(0),
    radius: new Float64Array(n),
    tree: tree ?? new Uint32Array(n),
    trees: [...trees],
  }
  const mapped = onMap(values, log)
  const out = pieceColours(as, mapped, range, log, colormap)
  if (!tree) {
    for (let i = 0; i < n; i++) if (!mapped || Number.isNaN(mapped[i])) out[i] = NEUTRAL
  }
  return out
}
