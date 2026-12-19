// The view of a geometry store (a geometry/1 store's vessel trees, GeometryView.vue) in the
// page's URL: `colour=` what the trees are coloured by (`tree`, or a quantity of their edges by
// its name, geometry-colour.ts `parseColour`), `terminals=` their terminals (`0` off, `1` by tree,
// or a quantity of theirs by its name; none: by tree up to `TERMINAL_BUDGET` terminals, off above
// it), `hull=` the hull they fill outlined (`1`, the default) or
// not (`0`), `segments=` the segment budget (a positive integer) above which the trees start as
// lines, and as for a result `vstyle=` how the trees are drawn (`tubes`, `lines`, `off`) and
// `trees=` those shown (vessels.ts). A value the view does not take is shown as the default, with
// a note which says so, and the address takes what is shown (view-param.ts `useViewParam`).
import { computed, type ComputedRef, type WritableComputedRef } from 'vue'
import type { GeometryStyle } from '../gpu3d/geometry-renderer'
import type { Quantity, Vessels } from '../source/types'
import { grouped } from './format'
import { autoRange, parseColour, type Colouring } from './geometry-colour'
import { logRange, resolveRange, scaleNote, scaleOf, type RangeMode } from './range'
import type { Parsed } from './view3d'
import { useViewParam, type ViewParam } from './view-param'
import { formatTrees, parseTrees } from './vessels'

/**
 * The segments above which the trees start as lines, where `segments=` gives no budget: the most
 * whose tubes turn within 33 ms a frame on an integrated GPU (the Intel UHD 770), rounded down to
 * a multiple of 50,000 (docs/results/2026-12-cube-trees-viewer.md).
 */
export const SEGMENT_BUDGET = 50_000

/**
 * The terminals up to which they start shown (by tree) where `terminals=` gives none; above it
 * they start off, since their dots cover the trees (the 10000 and 100000 cube sets, with 40,004
 * and 400,004 terminals).
 */
export const TERMINAL_BUDGET = 10_000

/** The styles the trees are drawn in. */
export const GEOMETRY_STYLES: readonly GeometryStyle[] = ['tubes', 'lines', 'off']

/** How the terminals are shown: not, each by its tree, or by a quantity of theirs. */
export type TerminalShow = { by: 'off' } | { by: 'tree' } | { by: 'quantity'; key: string }

/** The segment budget of `segments=`: a positive integer; else the default, said. */
export function parseSegments(text: string | undefined): Parsed<number> {
  if (!text) return { value: SEGMENT_BUDGET, note: '' }
  if (/^[1-9]\d*$/.test(text)) return { value: Number(text), note: '' }
  return {
    value: SEGMENT_BUDGET,
    note: `The segment budget ${text} is not a positive integer: it is ${String(SEGMENT_BUDGET)}.`,
  }
}

/** The style the trees start in where none is given: lines above the budget, else tubes. */
export function startStyle(segments: number, budget: number): GeometryStyle {
  return segments > budget ? 'lines' : 'tubes'
}

/** What the tubes are said of above the budget (empty at or below it). */
export function tubesNote(segments: number, budget: number): string {
  return segments > budget ? `tubes for ${grouped(segments)} segments may be slow` : ''
}

/** How `count` terminals start where none is given: by tree up to the budget, else off. */
export function startTerminals(count: number): TerminalShow {
  return count > TERMINAL_BUDGET ? { by: 'off' } : { by: 'tree' }
}

/** What the terminals are said of: off above the budget, while they are off; else empty. */
export function terminalsNote(count: number, shown: TerminalShow): string {
  return count > TERMINAL_BUDGET && shown.by === 'off' ? `off for ${grouped(count)} terminals` : ''
}

/** The style of `vstyle=`: one of the styles; else the start style, said. */
function styleParam(start: GeometryStyle): ViewParam<GeometryStyle> {
  return {
    parse(text) {
      if (!text) return { value: start, note: '' }
      const style = GEOMETRY_STYLES.find((s) => s === text)
      if (style) return { value: style, note: '' }
      return {
        value: start,
        note:
          `The vessel style ${text} is none of tubes, lines and off: ` +
          `the trees are drawn as ${start}.`,
      }
    },
    format: (style) => style,
  }
}

/** The quantity of `quantities` which `text` names, by its key or else its name. */
function quantityOf(text: string, quantities: readonly Quantity[]): Quantity | undefined {
  return quantities.find((q) => q.key === text) ?? quantities.find((q) => q.name === text)
}

/** A quantity as the address names it: by its name where that is one alone, else by its key. */
export function quantityText(key: string, quantities: readonly Quantity[]): string {
  const q = quantities.find((x) => x.key === key)
  if (!q) return key
  return quantities.filter((x) => x.name === q.name).length === 1 ? q.name : q.key
}

/** The colouring as `colour=` takes it: `tree`, or the quantity (`quantityText`). */
export function formatColour(colour: Colouring, quantities: readonly Quantity[]): string {
  return colour.by === 'tree' ? 'tree' : quantityText(colour.key, quantities)
}

/**
 * The terminals of `terminals=` among the terminal `quantities`: none as they start (`start`, by
 * tree unless given), `0` off, `1` by tree, a quantity by its key or name; else by tree, said.
 */
export function parseTerminals(
  text: string | undefined,
  quantities: readonly Quantity[],
  start: TerminalShow = { by: 'tree' },
): Parsed<TerminalShow> {
  if (!text) return { value: start, note: '' }
  if (text === '1') return { value: { by: 'tree' }, note: '' }
  if (text === '0') return { value: { by: 'off' }, note: '' }
  const q = quantityOf(text, quantities)
  if (q) return { value: { by: 'quantity', key: q.key }, note: '' }
  return {
    value: { by: 'tree' },
    note: `The terminals have no quantity ${text}: they are coloured by tree.`,
  }
}

/** The terminals as `terminals=` takes them. */
export function formatTerminals(shown: TerminalShow, quantities: readonly Quantity[]): string {
  if (shown.by === 'off') return '0'
  return shown.by === 'tree' ? '1' : quantityText(shown.key, quantities)
}

/** The hull of `hull=`: `1` (or none) shown, `0` not; else shown, said. */
export function parseHull(text: string | undefined): Parsed<boolean> {
  if (!text || text === '1') return { value: true, note: '' }
  if (text === '0') return { value: false, note: '' }
  return { value: true, note: `The hull ${text} is neither 1 nor 0: it is shown.` }
}

/** The parameters of the address of a geometry's view. */
export type GeometryParam = 'colour' | 'terminals' | 'hull' | 'segments' | 'vstyle' | 'trees'

/** What the geometry view shows, from the address and as the user chooses. */
export interface GeometryViewState {
  /** How the trees are drawn. */
  style: WritableComputedRef<GeometryStyle>
  /** What the trees are coloured by. */
  colour: WritableComputedRef<Colouring>
  /** How the terminals are shown. */
  terminals: WritableComputedRef<TerminalShow>
  /** Whether the hull is outlined. */
  hull: WritableComputedRef<boolean>
  /** The trees shown, in the geometry's order. */
  trees: WritableComputedRef<string[]>
  /** The segment budget (`segments=`, read once). */
  budget: number
  /** What the tubes are said of: above the budget, that they may be slow; else empty. */
  tubesNote: string
  /** What the terminals are said of: off above their budget, while they are off; else empty. */
  terminalsNote: ComputedRef<string>
}

/**
 * The view of a geometry of `segments` segments of the trees `trees`, the edges' `quantities`, the
 * terminals' (`terminals`) and their number (`points`), from the host's parameters (`given`), as
 * view-param.ts keeps them: what they give that the view does not take is shown as the default and
 * said (`note`), and the address takes it as shown (`report`); the user's choices are reported as
 * the address holds them.
 * The trees start as lines above the budget where `vstyle=` gives no style, and the terminals off
 * above theirs where `terminals=` gives none; neither start is reported.
 */
export function geometryView(
  of: {
    segments: number
    trees: readonly string[]
    quantities: readonly Quantity[]
    terminals: readonly Quantity[]
    points: number
  },
  given: () => Partial<Record<GeometryParam, string | undefined>>,
  report: (name: GeometryParam, text: string) => void,
  note: (name: GeometryParam, note: string) => void,
): GeometryViewState {
  const bind = <T>(name: Exclude<GeometryParam, 'segments'>, param: ViewParam<T>) =>
    useViewParam(
      param,
      () => given()[name],
      (text) => {
        report(name, text)
      },
      (said) => {
        note(name, said)
      },
    )
  const segments = parseSegments(given().segments)
  note('segments', segments.note)
  const budget = segments.value
  const trees = bind('trees', {
    parse: (text) => parseTrees(text, of.trees, 'geometry'),
    format: (names) => formatTrees(names, of.trees),
  })
  const terminals = bind('terminals', {
    parse: (text) => parseTerminals(text, of.terminals, startTerminals(of.points)),
    format: (shown) => formatTerminals(shown, of.terminals),
  })
  return {
    style: bind('vstyle', styleParam(startStyle(of.segments, budget))),
    colour: bind('colour', {
      parse: (text) => parseColour(text, of.quantities),
      format: (colour) => formatColour(colour, of.quantities),
    }),
    terminals,
    hull: bind('hull', { parse: parseHull, format: (on) => (on ? '1' : '0') }),
    trees: computed({
      get: () => trees.value,
      // in the geometry's order
      set: (next) => (trees.value = of.trees.filter((name) => next.includes(name))),
    }),
    budget,
    tubesNote: tubesNote(of.segments, budget),
    terminalsNote: computed(() => terminalsNote(of.points, terminals.value)),
  }
}

/**
 * How a quantity's colours span its values: the range auto or fixed, the scale the user asked for
 * (none: as `startsLog` starts it).
 */
export interface ScaleChoice {
  rangeMode: RangeMode
  fixed: [number, number]
  log?: boolean | undefined
}

/** The span of values (the largest over the least) above which a scale starts log. */
export const LOG_START_SPAN = 100

/**
 * Whether the colours of values of the range `auto` (of the trees shown) start in log: where all
 * are above 0 and the largest is more than `LOG_START_SPAN` times the least (the flows of a tree,
 * over decades from its root to its terminals; its radii).
 */
export function startsLog(auto: readonly [number, number] | undefined): boolean {
  return auto !== undefined && auto[0] > 0 && auto[1] / auto[0] > LOG_START_SPAN
}

const NONE = new Float64Array(0)

/**
 * The colour range of `values` (one per edge or terminal, each of the tree `tree` of `trees`) as
 * `choice` makes it: auto, over the values of the trees `shown`, or fixed (where both its ends are
 * numbers; else auto); in log where asked for (where not, as `startsLog` starts it) and the range
 * has a low end above 0 (from 0 or below, from the least value above 0), as a result's legend
 * makes it (range.ts). With the log asked for (`asked`), whether it is drawn in log, the auto range
 * (none: no value of the trees shown has a place on the map) and what the legend says of it.
 */
export function colourRange(
  values: Float64Array,
  tree: Uint32Array,
  trees: readonly string[],
  shown: readonly string[],
  choice: ScaleChoice,
): {
  range: [number, number]
  asked: boolean
  log: boolean
  auto: [number, number] | undefined
  note: string
} {
  // the pieces' trees alone, which is all of them the range reads
  const pieces: Vessels = { start: NONE, end: NONE, radius: NONE, tree, trees: [...trees] }
  const auto = autoRange(values, pieces, shown, false)
  const least = autoRange(values, pieces, shown, true)?.[0]
  const fixed = choice.rangeMode === 'fixed' && choice.fixed.every(Number.isFinite)
  const linear = resolveRange({
    mode: fixed ? 'fixed' : 'all',
    frame: auto,
    all: auto,
    fixed: choice.fixed,
  })
  const asked = choice.log ?? startsLog(auto)
  const scale = logRange(linear, least)
  const range = asked ? scale.range : linear
  const made = fixed ? 'Fixed range' : 'Range of the trees shown'
  const said = scaleNote(scale, asked, 'the least value above 0')
  return {
    range,
    asked,
    log: scaleOf(range, asked) === 'log',
    auto,
    note: said ? `${made}, ${said}` : made,
  }
}

/**
 * How many of the items of the trees `tree` (each one's index in `trees`) are of the trees `shown`;
 * an item of no tree of the list (an index past it) is.
 */
export function shownCount(
  tree: Uint32Array,
  trees: readonly string[],
  shown: readonly string[],
): number {
  const on = trees.map((name) => shown.includes(name))
  let n = 0
  for (const t of tree) if (on[t] ?? true) n++
  return n
}

/**
 * Why the legend of a quantity of the items `what` (plural) has no colour bar: none of them is of
 * the trees shown (`shown` of them are), or none of those has a value with a place on the map
 * (`made`, `colourRange`'s, without an auto range; none: the values are being read); empty: it
 * has one.
 */
export function withoutBar(
  what: string,
  shown: number,
  made: { auto: [number, number] | undefined } | undefined,
): string {
  if (shown === 0) return `No ${what} are shown.`
  if (made && !made.auto) return `None of the ${what} shown has a value: they are coloured by tree.`
  return ''
}
