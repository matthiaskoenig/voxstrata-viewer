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
  shownCount,
  startTerminals,
  TERMINAL_BUDGET,
  terminalsNote,
  startsLog,
  withoutBar,
  LOG_START_SPAN,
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

describe('the terminals at the start', () => {
  test('by tree up to the budget, off above it', () => {
    expect(TERMINAL_BUDGET).toBe(10_000)
    expect(startTerminals(10_000)).toEqual({ by: 'tree' })
    expect(startTerminals(10_001)).toEqual({ by: 'off' })
    expect(startTerminals(0)).toEqual({ by: 'tree' })
  })

  test('off above the budget is said while they are off', () => {
    expect(terminalsNote(10_000, { by: 'off' })).toBe('')
    expect(terminalsNote(400_004, { by: 'off' })).toBe('off for 400\u202f004 terminals')
    expect(terminalsNote(400_004, { by: 'tree' })).toBe('')
  })

  test('none given takes the start; 1 and 0 as given', () => {
    expect(parseTerminals(undefined, POINTS, { by: 'off' })).toEqual({
      value: { by: 'off' },
      note: '',
    })
    expect(parseTerminals('1', POINTS, { by: 'off' })).toEqual({ value: { by: 'tree' }, note: '' })
    expect(parseTerminals('0', POINTS, { by: 'tree' })).toEqual({ value: { by: 'off' }, note: '' })
  })
})

/** A geometry's view of `given`, its reports and notes kept. */
function viewOf(given: Partial<Record<GeometryParam, string>>, segments = 84, points = 44) {
  const host = ref(given)
  const reported: [GeometryParam, string][] = []
  const notes: Partial<Record<GeometryParam, string>> = {}
  const view = geometryView(
    { segments, trees: TREES, quantities: QUANTITIES, terminals: POINTS, points },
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

  test('above the terminal budget: the terminals start off, unreported; 1 shows them', () => {
    const many = viewOf({}, 84, 40_004)
    expect(many.view.terminals.value).toEqual({ by: 'off' })
    expect(many.reported).toEqual([])
    expect(many.view.terminalsNote.value).toBe('off for 40\u202f004 terminals')
    many.view.terminals.value = { by: 'tree' }
    expect(many.view.terminalsNote.value).toBe('')
    const asked = viewOf({ terminals: '1' }, 84, 40_004)
    expect(asked.view.terminals.value).toEqual({ by: 'tree' })
    expect(asked.view.terminalsNote.value).toBe('')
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
      asked: false,
      log: false,
      auto: [-1, 100],
      note: 'Range of the trees shown',
    })
    expect(colourRange(values, tree, trees, ['A'], auto).range).toEqual([-1, 4])
  })

  test('log: from the least value above 0 of the trees shown', () => {
    expect(colourRange(values, tree, trees, trees, { ...auto, log: true })).toEqual({
      range: [4, 100],
      asked: true,
      log: true,
      auto: [-1, 100],
      note: 'Range of the trees shown, log from the least value above 0',
    })
  })

  test('fixed: the values entered', () => {
    const fixed = colourRange(values, tree, trees, trees, {
      ...auto,
      rangeMode: 'fixed',
      fixed: [0, 10],
    })
    expect(fixed).toMatchObject({ range: [0, 10], log: false, note: 'Fixed range' })
  })

  test('fixed without its ends (a session of another store): auto, and said so', () => {
    const made = colourRange(values, tree, trees, trees, { ...auto, rangeMode: 'fixed' })
    expect(made).toMatchObject({ range: [-1, 100], note: 'Range of the trees shown' })
  })

  test('none on the map: 0 to 1', () => {
    expect(
      colourRange(Float64Array.from([NaN, NaN, NaN, NaN]), tree, trees, trees, auto).range,
    ).toEqual([0, 1])
  })
})

describe('the scale a quantity starts in', () => {
  const tree = Uint32Array.from([0, 0, 1, 1])
  const trees = ['A', 'V']
  const start = { rangeMode: 'all' as const, fixed: [NaN, NaN] as [number, number] }

  test('log: all above 0, spanning more than a hundredfold', () => {
    expect(LOG_START_SPAN).toBe(100)
    expect(startsLog([1, 100.5])).toBe(true)
    // the flows of the cube sets (mL/min) and their radii (um)
    expect(startsLog([1.3e-4, 1350])).toBe(true)
    expect(startsLog([31, 4030])).toBe(true)
  })

  test('linear: a hundredfold or less, a value at or below 0, or none', () => {
    expect(startsLog([1, 100])).toBe(false)
    expect(startsLog([0, 1e6])).toBe(false)
    expect(startsLog([-1, 1e6])).toBe(false)
    expect(startsLog(undefined)).toBe(false)
  })

  test('of the trees shown, unless the user chose', () => {
    // A's flows span 1e4, V's 2
    const flows = Float64Array.from([0.1, 1000, 2, 4])
    const all = colourRange(flows, tree, trees, trees, start)
    expect(all).toMatchObject({
      range: [0.1, 1000],
      asked: true,
      log: true,
      note: 'Range of the trees shown, log',
    })
    expect(colourRange(flows, tree, trees, ['V'], start)).toMatchObject({
      asked: false,
      log: false,
    })
    expect(colourRange(flows, tree, trees, trees, { ...start, log: false })).toMatchObject({
      range: [0.1, 1000],
      asked: false,
      log: false,
    })
    expect(colourRange(flows, tree, trees, ['V'], { ...start, log: true })).toMatchObject({
      asked: true,
      log: true,
    })
  })

  test('a value at 0 of the trees shown: linear', () => {
    const flows = Float64Array.from([0, 1000, 2, 4])
    expect(colourRange(flows, tree, trees, trees, start)).toMatchObject({ log: false })
  })
})

describe('the items of the trees shown', () => {
  const tree = Uint32Array.from([0, 1, 0, 7])

  test('counted by their trees; one of no tree of the list, whatever the trees', () => {
    expect(shownCount(tree, ['A', 'V'], ['A', 'V'])).toBe(4)
    expect(shownCount(tree, ['A', 'V'], ['A'])).toBe(3)
    expect(shownCount(tree, ['A', 'V'], [])).toBe(1)
  })
})

describe('a legend without a colour bar', () => {
  const tree = Uint32Array.from([0, 0, 1])
  const trees = ['A', 'V']
  const start = { rangeMode: 'all' as const, fixed: [NaN, NaN] as [number, number] }

  test('a quantity of no value (NaN at every terminal): said, coloured by tree', () => {
    const made = colourRange(Float64Array.from([NaN, NaN, NaN]), tree, trees, trees, start)
    expect(withoutBar('terminals', shownCount(tree, trees, trees), made)).toBe(
      'None of the terminals shown has a value: they are coloured by tree.',
    )
  })

  test('no value of the trees shown, while another tree has', () => {
    const values = Float64Array.from([NaN, NaN, 5])
    expect(withoutBar('terminals', 2, colourRange(values, tree, trees, ['A'], start))).not.toBe('')
    expect(withoutBar('terminals', 1, colourRange(values, tree, trees, ['V'], start))).toBe('')
  })

  test('no item of the trees shown; the values being read; a bar', () => {
    expect(withoutBar('vessels', 0, undefined)).toBe('No vessels are shown.')
    expect(withoutBar('terminals', 3, undefined)).toBe('')
    const made = colourRange(Float64Array.from([1, 2, 3]), tree, trees, trees, start)
    expect(withoutBar('terminals', 3, made)).toBe('')
  })
})
