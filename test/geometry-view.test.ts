import { describe, expect, test } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Quantity } from '../src/source/types'
import {
  colourRange,
  formatColour,
  geometryView,
  parseHull,
  parseSegments,
  parseTerminals,
  SEGMENT_BUDGET,
  shownTerminals,
  startStyle,
  tubesNote,
  type GeometryParam,
} from '../src/ui/geometry-view'

const QUANTITIES: Quantity[] = [
  { key: 'radius', name: 'radius', on: 'radius', unit: 'um' },
  { key: 'edges/flows', name: 'flows', on: 'edges', unit: 'um^3/s' },
  { key: 'edges/pressure', name: 'pressure', on: 'edges', unit: 'Pa' },
  { key: 'nodes/pressure', name: 'pressure', on: 'nodes', unit: 'Pa' },
]
const POINTS: Quantity[] = [
  { key: 'points/flow', name: 'flow', on: 'points', unit: 'um^3/s' },
  { key: 'points/pressure', name: 'pressure', on: 'points', unit: 'Pa' },
]
const TREES = ['A', 'P', 'V', 'B']

describe('the parameters of a geometry in the address', () => {
  test('segments: a positive integer, else the default, said', () => {
    expect(parseSegments(undefined)).toEqual({ value: SEGMENT_BUDGET, note: '' })
    expect(parseSegments('')).toEqual({ value: SEGMENT_BUDGET, note: '' })
    expect(parseSegments('5000')).toEqual({ value: 5000, note: '' })
    for (const text of ['abc', '0', '-3', '1.5', '1e5', ' 7']) {
      const parsed = parseSegments(text)
      expect(parsed.value).toBe(SEGMENT_BUDGET)
      expect(parsed.note).toBe(
        `The segment budget ${text} is not a positive integer: it is ${String(SEGMENT_BUDGET)}.`,
      )
    }
  })

  test('terminals: 0 off, 1 (or none) by tree, a quantity of theirs; else by tree, said', () => {
    expect(parseTerminals(undefined, POINTS)).toEqual({ value: { by: 'tree' }, note: '' })
    expect(parseTerminals('1', POINTS)).toEqual({ value: { by: 'tree' }, note: '' })
    expect(parseTerminals('0', POINTS)).toEqual({ value: { by: 'off' }, note: '' })
    expect(parseTerminals('pressure', POINTS)).toEqual({
      value: { by: 'quantity', key: 'points/pressure' },
      note: '',
    })
    expect(parseTerminals('points/flow', POINTS)).toEqual({
      value: { by: 'quantity', key: 'points/flow' },
      note: '',
    })
    expect(parseTerminals('flows', POINTS)).toEqual({
      value: { by: 'tree' },
      note: 'The terminals have no quantity flows: they are coloured by tree.',
    })
  })

  test('hull: 1 (or none) shown, 0 not; else shown, said', () => {
    expect(parseHull(undefined)).toEqual({ value: true, note: '' })
    expect(parseHull('1')).toEqual({ value: true, note: '' })
    expect(parseHull('0')).toEqual({ value: false, note: '' })
    expect(parseHull('yes')).toEqual({
      value: true,
      note: 'The hull yes is neither 1 nor 0: it is shown.',
    })
  })

  test('a colour is written by its name, by its key where the name is not one', () => {
    expect(formatColour({ by: 'tree' }, QUANTITIES)).toBe('tree')
    expect(formatColour({ by: 'quantity', key: 'edges/flows' }, QUANTITIES)).toBe('flows')
    expect(formatColour({ by: 'quantity', key: 'nodes/pressure' }, QUANTITIES)).toBe(
      'nodes/pressure',
    )
  })

  test('the start style: tubes at or below the budget, lines above, said', () => {
    expect(startStyle(200_000, 200_000)).toBe('tubes')
    expect(startStyle(200_001, 200_000)).toBe('lines')
    expect(tubesNote(200_000, 200_000)).toBe('')
    expect(tubesNote(200_001, 200_000)).toBe('tubes for 200\u202f001 segments may be slow')
  })
})

/** A geometry's view of `given`, its reports and notes kept. */
function viewOf(given: Partial<Record<GeometryParam, string>>, segments = 84) {
  const host = ref(given)
  const reported: [GeometryParam, string][] = []
  const notes: Partial<Record<GeometryParam, string>> = {}
  const view = geometryView(
    { segments, trees: TREES, quantities: QUANTITIES, terminals: POINTS },
    () => host.value,
    (name, text) => reported.push([name, text]),
    (name, note) => (notes[name] = note),
  )
  return { host, view, reported, notes }
}

describe('the view state of a geometry', () => {
  test('none given: tubes by tree, the terminals by tree, the hull, every tree', () => {
    const { view, reported, notes } = viewOf({})
    expect(view.style.value).toBe('tubes')
    expect(view.colour.value).toEqual({ by: 'tree' })
    expect(view.terminals.value).toEqual({ by: 'tree' })
    expect(view.hull.value).toBe(true)
    expect(view.trees.value).toEqual(TREES)
    expect(view.budget).toBe(SEGMENT_BUDGET)
    expect(view.tubesNote).toBe('')
    expect(reported).toEqual([])
    expect(Object.values(notes).filter(Boolean)).toEqual([])
  })

  test('a bad colour: by tree, said, and the address takes what is shown', () => {
    const { view, reported, notes } = viewOf({ colour: 'speed' })
    expect(view.colour.value).toEqual({ by: 'tree' })
    expect(notes.colour).toBe('The geometry has no quantity speed: it is coloured by tree.')
    expect(reported).toEqual([['colour', 'tree']])
  })

  test('segments=abc: refused, said, the default budget', () => {
    const { view, notes } = viewOf({ segments: 'abc' })
    expect(view.budget).toBe(SEGMENT_BUDGET)
    expect(notes.segments).toBe(
      `The segment budget abc is not a positive integer: it is ${String(SEGMENT_BUDGET)}.`,
    )
  })

  test('above the budget: lines at the start, tubes offered with the note', () => {
    const above = viewOf({ segments: '100' }, 101)
    expect(above.view.style.value).toBe('lines')
    expect(above.view.tubesNote).toBe('tubes for 101 segments may be slow')
    // the start style is no choice: the address is not told
    expect(above.reported).toEqual([])
    above.view.style.value = 'tubes'
    expect(above.reported).toEqual([['vstyle', 'tubes']])
    const at = viewOf({ segments: '100' }, 100)
    expect(at.view.style.value).toBe('tubes')
    expect(at.view.tubesNote).toBe('')
    // a style given is taken whatever the budget
    expect(viewOf({ segments: '100', vstyle: 'tubes' }, 101).view.style.value).toBe('tubes')
  })

  test('the user’s choices are reported as the address holds them', async () => {
    const { host, view, reported } = viewOf({})
    view.colour.value = { by: 'quantity', key: 'edges/flows' }
    view.terminals.value = { by: 'quantity', key: 'points/pressure' }
    view.hull.value = false
    view.trees.value = ['A', 'V', 'B']
    expect(reported).toEqual([
      ['colour', 'flows'],
      ['terminals', 'pressure'],
      ['hull', '0'],
      ['trees', 'A,V,B'],
    ])
    // the host's later values are shown, not reported back
    host.value = { colour: 'radius', terminals: '0' }
    await nextTick()
    expect(view.colour.value).toEqual({ by: 'quantity', key: 'radius' })
    expect(view.terminals.value).toEqual({ by: 'off' })
    expect(reported).toHaveLength(4)
  })
})

describe('the colours of a quantity', () => {
  // four edges: of A, A, P, V
  const tree = Uint32Array.from([0, 0, 1, 2])
  const trees = ['A', 'P', 'V']
  const values = Float64Array.from([-1, 4, 100, NaN])
  const auto = { rangeMode: 'all' as const, fixed: [NaN, NaN] as [number, number], log: false }

  test('auto: the range of the trees shown', () => {
    expect(colourRange(values, tree, trees, trees, auto)).toEqual({
      range: [-1, 100],
      log: false,
      note: 'Range of the trees shown',
    })
    expect(colourRange(values, tree, trees, ['A'], auto).range).toEqual([-1, 4])
  })

  test('log: from the least value above 0 of the trees shown', () => {
    expect(colourRange(values, tree, trees, trees, { ...auto, log: true })).toEqual({
      range: [4, 100],
      log: true,
      note: 'Range of the trees shown, log from the least value above 0',
    })
  })

  test('fixed: the values entered', () => {
    const fixed = colourRange(values, tree, trees, trees, {
      ...auto,
      rangeMode: 'fixed',
      fixed: [0, 10],
    })
    expect(fixed).toEqual({ range: [0, 10], log: false, note: 'Fixed range' })
  })

  test('none on the map: 0 to 1', () => {
    expect(
      colourRange(Float64Array.from([NaN, NaN, NaN, NaN]), tree, trees, trees, auto).range,
    ).toEqual([0, 1])
  })
})

describe('the terminals of the trees shown', () => {
  const position = Float64Array.from([0, 0, 0, 1, 1, 1, 2, 2, 2])
  const tree = Uint32Array.from([0, 1, 0])
  const colours = Uint32Array.from([10, 20, 30])

  test('every tree: the arrays themselves', () => {
    const all = shownTerminals(position, tree, colours, ['A', 'V'], ['A', 'V'])
    expect(all.position).toBe(position)
    expect(all.colours).toBe(colours)
  })

  test('a tree hidden: its terminals left out', () => {
    const some = shownTerminals(position, tree, colours, ['A', 'V'], ['A'])
    expect(Array.from(some.position)).toEqual([0, 0, 0, 2, 2, 2])
    expect(Array.from(some.colours)).toEqual([10, 30])
    expect(shownTerminals(position, tree, colours, ['A', 'V'], []).colours).toHaveLength(0)
  })
})
