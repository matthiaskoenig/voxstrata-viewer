<!--
  The view of a geometry store (a geometry/1 store of `voxstrata import`, GeometrySource): its
  vessel trees drawn without a mesh (gpu3d/geometry-renderer.ts) as tubes of their radii or as
  lines (`vstyle`; above the segment budget `segments` they start as lines, the tubes said to be
  slow), coloured by tree or by a quantity of their edges (`colour`) through the colour map of its
  legend (ColorLegend.vue, in the units the viewer shows: source/units.ts), the trees shown
  (`trees`), the terminals by tree, off, or by a quantity of theirs with a legend of its own
  (`terminals`; those of the trees shown), and the hull they fill outlined (`hull`). A colour
  scale starts log where the values of the trees shown are all above 0 and span more than a
  hundredfold (`startsLog`), unless the user chose; a legend with nothing of its quantity drawn
  (its trees hidden, no value of theirs, or its values not read, tried again as the user chooses it
  anew) says so, a node quantity's says it is the mean of each edge's two nodes, and a legend's
  title wraps whole on a line of its own, its controls under it. The orbit camera (`cam`) starts
  framed on the hull, else on the store's box; the pointer and the keys move
  it as in the 3D view of a result (a drag turns, a right drag or Shift and a drag pans, the wheel
  or a pinch zooms, a double click or a double tap resets; the arrows, + and -, Home and 0). A
  store without vessel graphs says that its polygons and rasters are not shown. It has no times.
  What the address gives that the view does not take is said over the picture (geometry-view.ts),
  and the user's choices are told the host as the address holds them; what is on the screen in
  the viewer's status (`geometry:<colour>`, its range and scale).
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, watch } from 'vue'
import type { ColormapName } from '../gpu/colormap'
import {
  createGeometryRenderer,
  type GeometryRenderer,
  type GeometryStyle,
} from '../gpu3d/geometry-renderer'
import {
  defaultOrbit,
  formatOrbit,
  orbitBy,
  panBy,
  parseOrbit,
  zoomBy,
  type Orbit,
} from '../gpu3d/orbit'
import { treeColour, treeLabel } from '../gpu3d/tubes'
import type { GeometrySource, Quantity } from '../source/types'
import { shownUnit } from '../source/units'
import ColorLegend from './ColorLegend.vue'
import { displayUnits, grouped } from './format'
import { edgeColours, pointColours, type Colouring } from './geometry-colour'
import {
  colourRange,
  formatColour,
  formatTerminals,
  geometryView,
  quantityText,
  shownCount,
  withoutBar,
  type GeometryParam,
  type TerminalShow,
} from './geometry-view'
import { OrbitLink } from './orbit-link'
import { round3, type RangeMode } from './range'
import { useSession } from './session'
import { throttle } from './throttle'
import type { ViewerStatus } from './types'
import { camNote, DOUBLE_MS, DOUBLE_SLOP } from './view3d'
import { KEY_PX, KEYS_3D, viewKey } from './view-keys'

const props = defineProps<{
  source: GeometrySource
  colour?: string | undefined
  terminals?: string | undefined
  hull?: string | undefined
  segments?: string | undefined
  vstyle?: string | undefined
  trees?: string | undefined
  cam?: string | undefined
}>()

const emit = defineEmits<{
  /** The user chose the colour, the terminals, the hull, the style or the trees shown. */
  colour: [text: string]
  terminals: [text: string]
  hull: [text: string]
  vstyle: [text: string]
  trees: [text: string]
  /** The user moved the camera (empty: the default view). */
  cam: [text: string]
  status: [status: ViewerStatus]
  error: [message: string]
}>()

const source = props.source
const vessels = source.vessels
const treeNames = vessels?.trees ?? []
const segmentCount = vessels?.radius.length ?? 0
const terminalSet = source.terminals
const pointQuantities = terminalSet?.quantities ?? []

/** What the address gave that the view does not take, said over the picture, by parameter. */
const notes = ref<Partial<Record<GeometryParam | 'cam', string>>>({})
function noteOf(name: GeometryParam | 'cam', note: string): void {
  const others = Object.fromEntries(
    Object.entries(notes.value).filter(([key]) => key !== name),
  ) as Partial<Record<GeometryParam | 'cam', string>>
  notes.value = note ? { ...others, [name]: note } : others
}

const view = geometryView(
  {
    segments: segmentCount,
    trees: treeNames,
    quantities: source.quantities,
    terminals: pointQuantities,
    points: terminalSet?.tree.length ?? 0,
  },
  () => ({
    colour: props.colour,
    terminals: props.terminals,
    hull: props.hull,
    segments: props.segments,
    vstyle: props.vstyle,
    trees: props.trees,
  }),
  (name, text) => {
    if (name !== 'segments') (emit as (event: GeometryParam, text: string) => void)(name, text)
  },
  noteOf,
)
const {
  style: styleShown,
  colour: colouring,
  terminals: terminalShow,
  hull: hullShown,
  trees: treesShown,
  terminalsNote,
} = view

// --- the colour scales: a quantity's colormap, range and scale, kept in the session ------------

interface Scale {
  colormap: ColormapName
  rangeMode: RangeMode
  /** The ends of a fixed range: not numbers, of the auto range once the values are read. */
  fixed: [number, number]
  /** Log (true) or linear, as the user chose; undefined: as the values start it (`startsLog`). */
  log: boolean | undefined
}
const session = useSession()
const sessionKey = (key: string) => `geometry:${key}`
/** Each quantity's scale, from the session's where it has one. */
const scales = reactive<Record<string, Scale>>(
  Object.fromEntries(
    [...source.quantities, ...pointQuantities].map((q) => {
      const kept = session.scales[sessionKey(q.key)]
      const scale: Scale = {
        colormap: kept?.colormap ?? 'viridis',
        // a geometry has no times: its range is auto (of the trees shown) or fixed
        rangeMode: kept?.rangeMode === 'fixed' ? 'fixed' : 'all',
        fixed: [NaN, NaN],
        log: kept?.log,
      }
      return [q.key, scale]
    }),
  ),
)
watch(
  scales,
  (now) => {
    for (const [key, s] of Object.entries(now)) {
      session.scales[sessionKey(key)] = {
        colormap: s.colormap,
        rangeMode: s.rangeMode,
        ...(s.log === undefined ? {} : { log: s.log }),
      }
    }
  },
  { deep: true },
)

// --- the values of the quantities shown, in the units shown ------------------------------------

const byKey = new Map([...source.quantities, ...pointQuantities].map((q) => [q.key, q]))
/** The unit a quantity is shown in, and the factor from its stored values. */
const unitOf = (q: Quantity) => shownUnit(q.unit, q.name)
/** The values of each quantity read, in the units shown. */
const values = shallowRef<Map<string, Float64Array>>(new Map())
/** The quantities being read. */
const reading = new Set<string>()
/**
 * The quantities whose values could not be read, each with what went wrong: not waited for, said in
 * their legends and over the picture, read again when the user chooses one anew.
 */
const failed = shallowRef(new Map<string, string>())
const stop = new AbortController()
/** What went wrong in reading the values, said over the picture. */
const stageErrors = computed(() =>
  [...failed.value].map(([key, text]) => `${byKey.get(key)?.name ?? key}: ${text}`),
)

/** The trees of the items of `key`: of the edges, or of the terminals. */
function treeOf(key: string): Uint32Array | undefined {
  return source.quantities.some((q) => q.key === key) ? vessels?.tree : terminalSet?.tree
}

/** Reads the values of `key`, once. */
function read(key: string): void {
  const q = byKey.get(key)
  if (!q || values.value.has(key) || reading.has(key) || failed.value.has(key)) return
  reading.add(key)
  const { scale } = unitOf(q)
  source
    .values(key, stop.signal)
    .then((stored) => {
      if (stop.signal.aborted) return
      const shown = scale === 1 ? stored : stored.map((v) => v * scale)
      // fixed in the session, without ends: from the range of the trees shown, as a result's
      // variable fixed in another store starts fixed at the range of its first frame
      const s = scales[key]
      const tree = treeOf(key)
      if (s?.rangeMode === 'fixed' && !s.fixed.every(Number.isFinite) && tree) {
        const auto = colourRange(shown, tree, treeNames, treesShown.value, { ...s, log: false })
        s.fixed = [round3(auto.range[0]), round3(auto.range[1])]
      }
      values.value = new Map([...values.value, [key, shown]])
    })
    .catch((error: unknown) => {
      // the view stays, coloured by tree, and says what the values met
      if (stop.signal.aborted) return
      failed.value = new Map([...failed.value, [key, message(error)]])
    })
    .finally(() => {
      reading.delete(key)
    })
}

/** The quantity of the edges the trees are coloured by, none by tree. */
const edgeKey = computed(() =>
  colouring.value.by === 'quantity' ? colouring.value.key : undefined,
)
/** The quantity of the terminals they are coloured by, none by tree or off. */
const pointKey = computed(() =>
  terminalShow.value.by === 'quantity' ? terminalShow.value.key : undefined,
)
/** Reads `key` again where its values could not be read: chosen anew, it is tried again. */
function retry(key: string): void {
  if (!failed.value.has(key)) return
  failed.value = new Map([...failed.value].filter(([k]) => k !== key))
}
watch(
  [edgeKey, pointKey],
  ([edge, point], [oldEdge, oldPoint]) => {
    if (edge && edge !== oldEdge) retry(edge)
    if (point && point !== oldPoint) retry(point)
    if (edge) read(edge)
    if (point) read(point)
  },
  { immediate: true },
)

/**
 * A legend of a quantity of the items (`what`, plural) of the trees `tree`: its values, range,
 * scale (the log asked for, `asked`, and drawn, `log`), how the range is made, and why it has no
 * colour bar (`none`: no item of the trees shown is drawn, or none of them has a value; empty: it
 * has one).
 */
function legendOf(key: string | undefined, tree: Uint32Array | undefined, what: string) {
  if (key === undefined || !tree) return undefined
  const q = byKey.get(key)
  const v = values.value.get(key)
  const scale = scales[key]
  if (!q || !scale) return undefined
  const made = v ? colourRange(v, tree, treeNames, treesShown.value, scale) : undefined
  const error = failed.value.get(key)
  return {
    key,
    quantity: q,
    scale,
    values: v,
    range: made?.range ?? ([0, 1] as [number, number]),
    asked: made?.asked ?? scale.log ?? false,
    log: made?.log ?? false,
    note: made?.note ?? 'Reading…',
    units: unitOf(q).unit,
    none:
      error === undefined
        ? withoutBar(what, shownCount(tree, treeNames, treesShown.value), made)
        : `Its values could not be read (${error}): the ${what} are coloured by tree.`,
  }
}
const edgeLegend = computed(() => legendOf(edgeKey.value, vessels?.tree, 'vessels'))
const pointLegend = computed(() => legendOf(pointKey.value, terminalSet?.tree, 'terminals'))
/** The scale of the quantity `key` asked for by the user: log (`on`) or linear. */
function askLog(key: string | undefined, on: boolean): void {
  const scale = key === undefined ? undefined : scales[key]
  if (scale) scale.log = on
}
/**
 * The title of a legend: the quantity as the address names it, a node's said to be the mean of
 * each edge's two nodes (as the vessels show it), for the terminals said so.
 */
const edgeTitle = computed(() => {
  const legend = edgeLegend.value
  if (!legend) return ''
  const text = quantityText(legend.key, source.quantities)
  return legend.quantity.on === 'nodes' ? `${text}, mean of each edge's two nodes` : text
})
const pointTitle = computed(() =>
  pointLegend.value ? `terminal ${quantityText(pointLegend.value.key, pointQuantities)}` : '',
)

// --- the controls -------------------------------------------------------------------------------

const STYLES: Record<GeometryStyle, string> = { tubes: 'Tubes', lines: 'Lines', off: 'Off' }

/** A quantity as its list names it: by its name where that is one alone, with its unit. */
function optionOf(q: Quantity, among: readonly Quantity[]): { value: string; text: string } {
  const value = quantityText(q.key, among)
  const unit = unitOf(q).unit
  return { value, text: unit ? `${value} (${displayUnits(unit)})` : value }
}
/** The colour list's quantities in their groups: the edges' (and the radius), the nodes'. */
const colourGroups = [
  {
    label: 'Edges',
    items: source.quantities.filter((q) => q.on !== 'nodes'),
  },
  {
    label: "Nodes, the mean of an edge's two",
    items: source.quantities.filter((q) => q.on === 'nodes'),
  },
]
  .filter((g) => g.items.length > 0)
  .map((g) => ({ label: g.label, items: g.items.map((q) => optionOf(q, source.quantities)) }))
const pointOptions = pointQuantities.map((q) => optionOf(q, pointQuantities))

const colourText = computed({
  get: () => formatColour(colouring.value, source.quantities),
  set: (text: string) => {
    const q =
      source.quantities.find((x) => x.key === text) ??
      source.quantities.find((x) => x.name === text)
    colouring.value = q ? ({ by: 'quantity', key: q.key } satisfies Colouring) : { by: 'tree' }
  },
})
const terminalsText = computed({
  get: () => formatTerminals(terminalShow.value, pointQuantities),
  set: (text: string) => {
    const q =
      pointQuantities.find((x) => x.key === text) ?? pointQuantities.find((x) => x.name === text)
    terminalShow.value = (
      text === '0' ? { by: 'off' } : q ? { by: 'quantity', key: q.key } : { by: 'tree' }
    ) satisfies TerminalShow
  },
})

/** The trees of the tool bar: each with its name and swatch. */
const treeChoices = treeNames.map((name) => {
  const [r, g, b] = treeColour(name, treeNames)
  return { name, label: treeLabel(name), colour: `rgb(${String(r)}, ${String(g)}, ${String(b)})` }
})
function showTree(name: string, on: boolean): void {
  treesShown.value = on ? [...treesShown.value, name] : treesShown.value.filter((n) => n !== name)
}

const treesLabel = useId()
const hullLabel = useId()
const hintId = useId()

/** The store's facts beside its title. */
const facts = computed(() => {
  const out: { key: string; value: string }[] = []
  if (vessels) out.push({ key: 'segments', value: grouped(segmentCount) })
  if (terminalSet) out.push({ key: 'terminals', value: grouped(terminalSet.tree.length) })
  return out
})

/** Whether the view draws anything (trees, terminals, a hull): its tool bar is shown. */
const drawsAny = !!vessels || !!terminalSet || !!source.hull

/** Whether a legend is beside the picture: of a quantity, or of the trees. */
const hasSide = computed(
  () => edgeLegend.value !== undefined || treeChoices.length > 0 || pointLegend.value !== undefined,
)

/** What the view says over the picture: the address's notes. */
const stageNotices = computed(() => Object.values(notes.value).filter(Boolean))

// --- the camera ---------------------------------------------------------------------------------

/** What the default view frames: the hull the trees fill, else the store's box. */
const framed = source.hull ?? source.box
const orbit = new OrbitLink(
  (aspect) => defaultOrbit(framed, aspect),
  parseOrbit(props.cam, source.box),
)
if (props.cam && !parseOrbit(props.cam, source.box)) noteOf('cam', camNote(props.cam))
/** The camera as the address holds it: the host's, or the last reported. */
let camText = parseOrbit(props.cam, source.box) ? (props.cam ?? '') : ''
watch(
  () => props.cam,
  (text) => {
    if ((text ?? '') === camText) return
    camText = text ?? ''
    const o = parseOrbit(text, source.box)
    if (o) orbit.set(o)
    else orbit.reset()
    noteOf('cam', o || !text ? '' : camNote(text))
  },
)
/** The camera moved: reported a few times a second at most, the default view as none. */
const reportCam = throttle(() => {
  const o = orbit.current
  const text = !o || orbit.fitted ? '' : formatOrbit(o)
  if (text === camText) return
  camText = text
  noteOf('cam', '')
  emit('cam', text)
}, 250)
const offOrbit = orbit.on((o) => {
  if (stage.value) stage.value.dataset.cam = formatOrbit(o)
  renderer?.setOrbit(o)
  frame()
  reportCam()
})

// --- the renderer -------------------------------------------------------------------------------

const stage = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
const lost = ref(false)
let renderer: GeometryRenderer | undefined
let alive = true

onMounted(async () => {
  const element = canvas.value
  if (!element) return
  let r: GeometryRenderer
  try {
    r = await createGeometryRenderer(element)
  } catch (error) {
    emit('error', message(error))
    return
  }
  if (!alive) {
    r.destroy()
    return
  }
  renderer = r
  r.on('lost', () => (lost.value = true))
  r.on('restored', () => {
    lost.value = false
    frame()
  })
  r.on('resize', () => {
    orbit.resize(aspect(), self)
    const now = orbit.current
    if (now) r.setOrbit(now)
  })
  r.setBox(source.box)
  orbit.resize(aspect(), self)
  const now = orbit.current
  if (now) {
    r.setOrbit(now)
    if (stage.value) stage.value.dataset.cam = formatOrbit(now)
  }
  frame()
})

onBeforeUnmount(() => {
  alive = false
  stop.abort()
  offOrbit()
  reportCam.cancel()
  renderer?.destroy()
  renderer = undefined
})

/** This canvas, as the orbit link knows it. */
const self = {}

function size(): [number, number] {
  const box = canvas.value?.getBoundingClientRect()
  return [box?.width ?? 1, box?.height ?? 1]
}
function aspect(): number {
  const [w, h] = size()
  return h > 0 ? w / h : 1
}

/** The colours of the edges: none (by tree, the renderer's) until the values are read. */
const edgeColoursShown = computed(() => {
  const legend = edgeLegend.value
  if (!vessels || !legend?.values) return undefined
  return edgeColours(vessels, legend.values, legend.range, legend.log, legend.scale.colormap)
})
/** The colours of the terminals drawn (the renderer draws those of the trees shown). */
const terminalColours = computed(() => {
  if (!terminalSet || terminalShow.value.by === 'off') return undefined
  const legend = pointLegend.value
  return terminalShow.value.by === 'quantity' && legend?.values
    ? pointColours(
        terminalSet.tree,
        treeNames,
        legend.values,
        legend.range,
        legend.log,
        legend.scale.colormap,
      )
    : pointColours(terminalSet.tree, treeNames, undefined, [0, 1], false, 'viridis')
})

/**
 * What the status says is on the screen once the frame of these is drawn: the colour of the
 * trees (by tree until the values of a quantity are read), its range and scale.
 */
const wanted = computed(() => {
  const edge = edgeColoursShown.value ? edgeLegend.value : undefined
  return {
    drawn: !vessels ? 'geometry:none' : edge ? `geometry:${colourText.value}` : 'geometry:tree',
    drawnRange: edge ? `${String(edge.range[0])},${String(edge.range[1])}` : '',
    drawnScale: edge ? (edge.log ? 'log' : 'linear') : '',
  }
})
/** What is read and not drawn yet. */
const waiting = (key: string | undefined) =>
  key !== undefined && !values.value.has(key) && !failed.value.has(key)
const loading = computed(() => waiting(edgeKey.value) || waiting(pointKey.value))

let asked = 0
/** The status told last, as text: a frame which changes nothing of it (a turn) tells nothing. */
let told = ''
function tell(status: ViewerStatus): void {
  const text = JSON.stringify(status)
  if (text === told) return
  told = text
  emit('status', status)
}
/** Puts what is shown on the renderer and draws it; the status follows the frame. */
function frame(): void {
  const r = renderer
  if (!r) return
  r.setVessels(vessels, edgeColoursShown.value)
  r.setStyle(styleShown.value)
  r.setTrees(treesShown.value)
  const colours = terminalColours.value
  r.setTerminals(colours && terminalSet?.position, colours, terminalSet?.tree)
  r.setHull(hullShown.value ? source.hull : undefined)
  const mine = ++asked
  const status: ViewerStatus = { ...wanted.value, drawnSlice: '', busy: loading.value, written: 0 }
  // what changes is on the screen once the frame is drawn: busy until then
  if (JSON.stringify(status) !== told) tell({ ...status, busy: true })
  r.draw()
    .then(() => {
      if (mine === asked && alive) tell(status)
    })
    .catch((error: unknown) => {
      if (alive) emit('error', message(error))
    })
}
watch(
  [edgeColoursShown, terminalColours, styleShown, treesShown, hullShown, wanted, loading],
  () => {
    frame()
  },
  { flush: 'post' },
)

/** The fit of the tool bar: the default view. */
function fitView(): void {
  orbit.reset()
}

// --- the pointer and the keys -------------------------------------------------------------------

/** CSS px a press may move and still be a click. */
const CLICK_SLOP = 4

/** The view moved here: drawn (the link's listener). */
function move(o: Orbit): void {
  orbit.set(o, self)
}

const pointers = new Map<number, [number, number]>()
let press: { id: number; at: [number, number]; moved: boolean; pan: boolean } | undefined
/** A pinch: the fingers' distance and centre, and the orbit, when it started. */
let pinch: { distance: number; centre: [number, number]; orbit: Orbit } | undefined
/** The last click or tap, for a double one. */
let lastTap: { time: number; at: [number, number] } | undefined

function point(event: PointerEvent | WheelEvent): [number, number] {
  const box = canvas.value?.getBoundingClientRect()
  return [event.clientX - (box?.left ?? 0), event.clientY - (box?.top ?? 0)]
}

function fingers(): { distance: number; centre: [number, number] } | undefined {
  const [a, b] = [...pointers.values()]
  if (!a || !b) return undefined
  return {
    distance: Math.hypot(a[0] - b[0], a[1] - b[1]),
    centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
  }
}

function pinchOf(): typeof pinch {
  const now = fingers()
  const o = orbit.current
  return now && o ? { ...now, orbit: o } : undefined
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 && event.button !== 2) return
  canvas.value?.setPointerCapture(event.pointerId)
  const at = point(event)
  pointers.set(event.pointerId, at)
  if (pointers.size === 1) {
    press = { id: event.pointerId, at, moved: false, pan: event.button === 2 || event.shiftKey }
  } else {
    press = undefined
    pinch = pinchOf()
  }
}

function onPointerMove(event: PointerEvent): void {
  const before = pointers.get(event.pointerId)
  const o = orbit.current
  if (!before || !o) return
  const at = point(event)
  pointers.set(event.pointerId, at)
  if (pointers.size >= 2) {
    const next = fingers()
    if (pinch && next && pinch.distance > 0) {
      const zoomed = zoomBy(pinch.orbit, next.distance / pinch.distance, source.box)
      const dx = next.centre[0] - pinch.centre[0]
      const dy = next.centre[1] - pinch.centre[1]
      move(panBy(zoomed, dx, dy, size()[1]))
    }
    return
  }
  let from = before
  if (press && !press.moved) {
    press.moved = Math.hypot(at[0] - press.at[0], at[1] - press.at[1]) > CLICK_SLOP
    if (!press.moved) return
    from = press.at
  }
  const [dx, dy] = [at[0] - from[0], at[1] - from[1]]
  move(press?.pan ? panBy(o, dx, dy, size()[1]) : orbitBy(o, dx, dy))
}

function onPointerUp(event: PointerEvent): void {
  if (!pointers.delete(event.pointerId)) return
  if (press?.id === event.pointerId && !press.moved && !press.pan && event.button === 0) {
    tap(point(event), event.pointerType !== 'mouse', event.timeStamp)
  }
  press = undefined
  pinch = pointers.size >= 2 ? pinchOf() : undefined
}

function onPointerCancel(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  press = undefined
  pinch = undefined
}

/** A click or a tap: a second one soon after and near it resets the view. */
function tap(at: [number, number], touch: boolean, now: number): void {
  const near = touch ? DOUBLE_SLOP.touch : DOUBLE_SLOP.mouse
  if (
    lastTap &&
    now - lastTap.time <= DOUBLE_MS &&
    Math.hypot(at[0] - lastTap.at[0], at[1] - lastTap.at[1]) <= near
  ) {
    lastTap = undefined
    orbit.reset()
    return
  }
  lastTap = { time: now, at }
}

function onWheel(event: WheelEvent): void {
  const o = orbit.current
  if (!o) return
  event.preventDefault()
  // pixels, lines or pages of scroll alike: a notch of a wheel is about 100 px
  const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 800 : 1
  move(zoomBy(o, Math.exp((-event.deltaY * scale) / 500), source.box))
}

/** The keys of the focused canvas: the arrows turn (Shift: pan), + and - zoom, Home and 0 reset. */
function onKey(event: KeyboardEvent): void {
  const key = viewKey(event)
  const o = orbit.current
  if (!key || !o) return
  event.preventDefault()
  if (key.kind === 'fit') {
    orbit.reset()
    return
  }
  if (key.kind === 'zoom') move(zoomBy(o, key.factor, source.box))
  else {
    const [dx, dy] = [key.by[0] * KEY_PX, key.by[1] * KEY_PX]
    move(key.shift ? panBy(o, dx, dy, size()[1]) : orbitBy(o, dx, dy))
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** What the canvas shows, in words (its accessible name). */
const description = computed(() => {
  if (!vessels) return `The geometry ${source.title}: no vessel trees`
  const by = edgeLegend.value ? edgeLegend.value.quantity.name : 'tree'
  return `The vessel trees of ${source.title}, coloured by ${by}`
})
</script>

<template>
  <div class="shell geometry-view" :class="{ 'no-side': !hasSide }">
    <header class="head">
      <div class="title">
        <h1 :title="source.href">{{ source.title }}</h1>
        <span v-for="fact in facts" :key="fact.key" class="fact">
          <span class="fact-key">{{ fact.key }}</span> {{ fact.value }}
        </span>
      </div>
    </header>
    <div v-if="drawsAny" class="tools toolbar">
      <div v-if="vessels" class="control">
        <span class="label">Vessel style</span>
        <div class="checks look-row">
          <select
            v-model="styleShown"
            name="vessel-style"
            class="input look"
            aria-label="Vessel style"
            title="The trees as tubes of their radii, as lines, or not at all"
          >
            <option v-for="(text, value) in STYLES" :key="value" :value="value">{{ text }}</option>
          </select>
          <span v-if="view.tubesNote" class="tubes-note">{{ view.tubesNote }}</span>
        </div>
      </div>
      <label v-if="vessels" class="control">
        <span class="label">Colour</span>
        <span class="checks">
          <select v-model="colourText" name="colour" class="input look">
            <option value="tree">By tree</option>
            <optgroup v-for="g in colourGroups" :key="g.label" :label="g.label">
              <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
            </optgroup>
          </select>
        </span>
      </label>
      <div
        v-if="treeChoices.length"
        class="control control-vessels"
        role="group"
        :aria-labelledby="treesLabel"
      >
        <span :id="treesLabel" class="label">Vessel trees</span>
        <div class="checks">
          <label v-for="tree in treeChoices" :key="tree.name" class="check" :data-tree="tree.name">
            <input
              :name="`tree-${tree.name}`"
              type="checkbox"
              :checked="treesShown.includes(tree.name)"
              @change="showTree(tree.name, ($event.target as HTMLInputElement).checked)"
            />
            <span class="swatch" :style="{ background: tree.colour }"></span>
            <span>{{ tree.label }}</span>
          </label>
        </div>
      </div>
      <label v-if="terminalSet" class="control">
        <span class="label">Terminals</span>
        <span class="checks">
          <select v-model="terminalsText" name="terminals" class="input look">
            <option value="0">Off</option>
            <option value="1">By tree</option>
            <optgroup v-if="pointOptions.length" label="Quantities">
              <option v-for="o in pointOptions" :key="o.value" :value="o.value">
                {{ o.text }}
              </option>
            </optgroup>
          </select>
          <span v-if="terminalsNote" class="terminals-note">{{ terminalsNote }}</span>
        </span>
      </label>
      <div v-if="source.hull" class="control" role="group" :aria-labelledby="hullLabel">
        <span :id="hullLabel" class="label">Hull</span>
        <div class="checks">
          <label class="check" title="The outline of the box the trees fill">
            <input v-model="hullShown" name="hull" type="checkbox" />
            <span>Show</span>
          </label>
        </div>
      </div>
      <div class="control control-fit">
        <span class="label" aria-hidden="true">&nbsp;</span>
        <button type="button" class="button" @click="fitView">Fit view</button>
      </div>
    </div>
    <div ref="stage" class="stage">
      <div class="view-panel">
        <canvas
          ref="canvas"
          role="img"
          tabindex="0"
          :aria-label="description"
          :aria-describedby="hintId"
          :aria-keyshortcuts="KEYS_3D"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
          @wheel="onWheel"
          @keydown="onKey"
          @contextmenu.prevent
        ></canvas>
        <p :id="hintId" class="hint">
          Drag to turn, right drag or Shift and drag to pan, the wheel or a pinch to zoom, a double
          click to reset. Keys: the arrows turn, Shift and the arrows pan, + and - zoom, Home or 0
          resets.
        </p>
      </div>
      <p v-if="!vessels" class="stage-note" role="status">
        This store holds no vessel graphs; its polygons and rasters are not shown.
      </p>
      <div class="stage-messages">
        <div v-if="stageErrors.length" class="stage-errors" role="alert">
          <p v-for="text in stageErrors" :key="text">{{ text }}</p>
        </div>
        <div class="stage-notices" :class="{ shown: stageNotices.length > 0 }" role="status">
          <p v-for="text in stageNotices" :key="text">{{ text }}</p>
        </div>
        <p v-if="lost" class="stage-notices shown">The graphics device was lost. Restoring it…</p>
      </div>
    </div>
    <aside v-if="hasSide" class="side">
      <div class="legends">
        <template v-if="edgeLegend">
          <ColorLegend
            v-if="!edgeLegend.none"
            v-model:colormap="edgeLegend.scale.colormap"
            v-model:range-mode="edgeLegend.scale.rangeMode"
            v-model:fixed="edgeLegend.scale.fixed"
            data-legend="edges"
            :log="edgeLegend.asked"
            :range="edgeLegend.range"
            :label="edgeTitle"
            :units="edgeLegend.units"
            :note="edgeLegend.note"
            :steady="true"
            :title-row="true"
            @update:log="(on: boolean) => askLog(edgeKey, on)"
          />
          <section v-else class="legend-none" data-legend="edges">
            <h2 class="heading">
              {{ edgeTitle
              }}<span v-if="edgeLegend.units" class="units">
                ({{ displayUnits(edgeLegend.units) }})</span
              >
            </h2>
            <p class="note">{{ edgeLegend.none }}</p>
          </section>
        </template>
        <section v-else-if="treeChoices.length" class="tree-legend" data-legend="trees">
          <h2 class="heading">Coloured by tree</h2>
          <ul class="tree-list">
            <li v-for="tree in treeChoices" :key="tree.name">
              <span class="swatch" :style="{ background: tree.colour }"></span>
              {{ tree.label }}
            </li>
          </ul>
        </section>
        <template v-if="pointLegend">
          <ColorLegend
            v-if="!pointLegend.none"
            v-model:colormap="pointLegend.scale.colormap"
            v-model:range-mode="pointLegend.scale.rangeMode"
            v-model:fixed="pointLegend.scale.fixed"
            data-legend="terminals"
            :log="pointLegend.asked"
            :range="pointLegend.range"
            :label="pointTitle"
            :units="pointLegend.units"
            :note="pointLegend.note"
            :steady="true"
            :title-row="true"
            @update:log="(on: boolean) => askLog(pointKey, on)"
          />
          <section v-else class="legend-none" data-legend="terminals">
            <h2 class="heading">
              {{ pointTitle
              }}<span v-if="pointLegend.units" class="units">
                ({{ displayUnits(pointLegend.units) }})</span
              >
            </h2>
            <p class="note">{{ pointLegend.none }}</p>
          </section>
        </template>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.shell {
  display: grid;
  grid-template-areas:
    'head head'
    'tools tools'
    'stage side';
  grid-template-rows: auto auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr) 300px;
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
}

.head {
  display: flex;
  grid-area: head;
  gap: 12px;
  align-items: baseline;
  justify-content: space-between;
  padding: 12px 16px 0;
}

.title {
  display: flex;
  gap: 14px;
  align-items: baseline;
  min-width: 0;
}

h1 {
  overflow: hidden;
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fact {
  white-space: nowrap;
}

.fact-key {
  color: var(--_fg-soft);
  font-size: var(--_font-size-small);
}

/* the tool bar as a result's (ToolBar.vue) */
.tools {
  grid-area: tools;
  padding: 10px 16px 12px;
  border-bottom: 1px solid var(--_line);
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  align-items: flex-start;
}

.control {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: center;
  min-height: var(--_control-height);
}

.look-row {
  gap: 6px 10px;
}

.look {
  max-width: 28ch;
  padding: 0 2px 0 6px;
}

.check {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  white-space: nowrap;
}

.check input {
  margin: 0;
}

.tubes-note,
.terminals-note {
  color: var(--_fg-soft);
  font-size: var(--_font-size-small);
  white-space: nowrap;
}

.stage {
  position: relative;
  grid-area: stage;
  min-height: 0;
  background: var(--_bg-soft);
}

.view-panel {
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 100%;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: none;
}

canvas:active {
  cursor: grabbing;
}

canvas:focus-visible {
  outline: 2px solid var(--_accent);
  outline-offset: -2px;
}

/* the hint of the controls: for a screen reader, not on the screen */
.hint {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.stage-note {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 0 24px;
  color: var(--_fg-soft);
  text-align: center;
  pointer-events: none;
}

/* the errors over the notices, atop the picture; the canvas takes the pointer around them */
.stage-messages {
  position: absolute;
  top: 10px;
  right: 10px;
  left: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 560px;
  margin: 0 auto;
  pointer-events: none;
}

.stage-errors,
.stage-notices.shown {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--_line);
  border-radius: 6px;
  background: var(--_bg-card);
  box-shadow: var(--_shadow);
  pointer-events: auto;
  user-select: text;
}

.stage-errors {
  color: var(--_error);
}

.stage-messages p {
  margin: 0;
  overflow-wrap: anywhere;
}

.side {
  display: flex;
  grid-area: side;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
  padding: 14px 16px;
  overflow-y: auto;
  border-left: 1px solid var(--_line);
}

.legends {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* a quantity's legend while nothing of it is drawn: its title, and that */
.legend-none {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.legend-none .heading {
  overflow-wrap: break-word;
}

.legend-none .units {
  color: var(--_fg-soft);
  font-weight: 400;
}

.legend-none .note {
  margin: 0;
  color: var(--_fg-soft);
  font-size: var(--_font-size-small);
}

.tree-legend {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tree-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tree-list li {
  display: inline-flex;
  gap: 8px;
  align-items: center;
}

/* nothing beside the picture: it takes the width */
.shell.no-side {
  grid-template-areas:
    'head'
    'tools'
    'stage';
  grid-template-columns: minmax(0, 1fr);
}

@container (max-width: 719px) {
  .shell {
    grid-template-areas:
      'head'
      'tools'
      'stage'
      'side';
    grid-template-rows: auto;
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }

  .head {
    flex-wrap: wrap;
    gap: 2px 12px;
  }

  .stage {
    height: max(240px, min(72cqw, 60vh));
  }

  .side {
    overflow: visible;
    border-top: 1px solid var(--_line);
    border-left: 0;
  }
}
</style>
