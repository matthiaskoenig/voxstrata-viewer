import { describe, expect, test } from 'vitest'
import { autoRange, edgeColours, parseColour, pointColours } from '../src/ui/geometry-colour'
import { colormaps, sampleColormap } from '../src/gpu/colormap'
import { treeColour } from '../src/gpu3d/tubes'
import { packed } from '../voxel/gpu/vessel-pass'
import type { Quantity, Vessels } from '../src/source/types'

const quantities: Quantity[] = [
  { key: 'radius', name: 'radius', on: 'radius', unit: 'um' },
  { key: 'edges/flow', name: 'flow', on: 'edges', unit: 'um^3/s' },
]

/** Four edges: two of tree A, one of V, one of A. */
const vessels: Vessels = {
  start: new Float64Array(12),
  end: new Float64Array(12),
  radius: new Float64Array([1, 1, 1, 1]),
  tree: Uint32Array.from([0, 0, 1, 0]),
  trees: ['A', 'V'],
}

const treePacked = (name: string) => {
  const [r, g, b] = treeColour(name, vessels.trees)
  return packed(r, g, b)
}
const mapped = (t: number) => {
  const [r, g, b] = sampleColormap(colormaps.viridis, t)
  return packed(r, g, b)
}

describe('parseColour', () => {
  test('tree, a key and a name', () => {
    expect(parseColour(undefined, quantities)).toEqual({ value: { by: 'tree' }, note: '' })
    expect(parseColour('tree', quantities).value).toEqual({ by: 'tree' })
    expect(parseColour('edges/flow', quantities).value).toEqual({
      by: 'quantity',
      key: 'edges/flow',
    })
    expect(parseColour('flow', quantities).value).toEqual({ by: 'quantity', key: 'edges/flow' })
  })
  test('anything else is tree, said', () => {
    const p = parseColour('nope', quantities)
    expect(p.value).toEqual({ by: 'tree' })
    expect(p.note).toContain('nope')
  })
})

describe('autoRange', () => {
  const values = Float64Array.from([5, NaN, 2, 100])
  test('finite values of the shown trees only', () => {
    expect(autoRange(values, vessels, ['A', 'V'], false)).toEqual([2, 100])
    expect(autoRange(values, vessels, ['V'], false)).toEqual([2, 2])
    expect(autoRange(values, vessels, ['A'], false)).toEqual([5, 100])
  })
  test('none where none', () => {
    expect(autoRange(values, vessels, [], false)).toBeUndefined()
    expect(
      autoRange(Float64Array.from([NaN, NaN, NaN, NaN]), vessels, ['A'], false),
    ).toBeUndefined()
  })
  test('positive only on log', () => {
    const v = Float64Array.from([0, -1, 3, 0])
    expect(autoRange(v, vessels, ['A', 'V'], true)).toEqual([3, 3])
    expect(autoRange(v, vessels, ['A'], true)).toBeUndefined()
    expect(autoRange(v, vessels, ['A'], false)).toEqual([-1, 0])
  })
})

describe('edgeColours', () => {
  test('no values: the trees', () => {
    const c = edgeColours(vessels, undefined, [0, 1], false, 'viridis')
    expect(Array.from(c)).toEqual(['A', 'A', 'V', 'A'].map(treePacked))
  })
  test('the ends of the range are the ends of the map; NaN the tree', () => {
    const v = Float64Array.from([0, 10, NaN, 5])
    const c = edgeColours(vessels, v, [0, 10], false, 'viridis')
    expect(c[0]).toBe(mapped(0))
    expect(c[1]).toBe(mapped(1))
    expect(c[2]).toBe(treePacked('V'))
    expect(c[3]).toBe(mapped(0.5))
  })
  test('0 on log is the tree', () => {
    const v = Float64Array.from([0, 10, 1, 0])
    const c = edgeColours(vessels, v, [1, 10], true, 'viridis')
    expect(c[0]).toBe(treePacked('A'))
    expect(c[1]).toBe(mapped(1))
    expect(c[2]).toBe(mapped(0))
    expect(c[3]).toBe(treePacked('A'))
  })
})

describe('pointColours', () => {
  const tree = Uint32Array.from([1, 0, 1])
  test('no values: the tree of each terminal', () => {
    const c = pointColours(tree, vessels.trees, undefined, [0, 1], false, 'viridis')
    expect(Array.from(c)).toEqual(['V', 'A', 'V'].map(treePacked))
  })
  test('no values and no trees: neutral', () => {
    const c = pointColours(
      undefined,
      vessels.trees,
      Float64Array.from([NaN, 1]),
      [0, 1],
      false,
      'viridis',
    )
    expect(c[0]).toBe(packed(0xe6, 0xe6, 0xe6))
    expect(c[1]).toBe(mapped(1))
  })
  test('values: the map, the tree where not finite or not positive on log', () => {
    const v = Float64Array.from([0, 10, NaN])
    const c = pointColours(tree, vessels.trees, v, [0, 10], false, 'viridis')
    expect([c[0], c[1], c[2]]).toEqual([mapped(0), mapped(1), treePacked('V')])
    const l = pointColours(tree, vessels.trees, v, [1, 10], true, 'viridis')
    expect([l[0], l[1], l[2]]).toEqual([treePacked('V'), mapped(1), treePacked('V')])
  })
})
