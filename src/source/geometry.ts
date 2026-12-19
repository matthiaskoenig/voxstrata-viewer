// The source of a geometry/1 store, as `voxstrata import` writes it: Zarr v3, read with zarrita
// over HTTP, from a local folder or through a readable the page holds (location.ts). A store read
// over HTTP cannot be listed, so its root `zarr.json` lists every group and array below it (Zarr
// v3 consolidated metadata, inline), which zarrita's `withConsolidatedMetadata` reads: the graphs
// (`graphs/<source>.<tree>`), the terminals (`points/<source>.terminals`) and the names of their
// data come from it, and no array's metadata is asked for again. Opening reads the geometry: per
// graph its node positions, its edges and their radii, per terminal set its positions and labels
// (`label`, a code per terminal, u8 or u32, its names in the array's attribute `label_names`, each
// the tree of its terminal); a datum is read when it is first asked for (`values`), and kept.
import * as zarr from 'zarrita'
import type { Box3 } from '../slice/plane'
import { readable } from '../ui/format'
import { open, whole, type Fail, type Root, type Store } from './arrays'
import type { RequestFetch } from './index-fetch'
import { readerOf, readRoot, type RootNode } from './location'
import type { GeometrySource, Quantity, StoreLocation, Terminals, Vessels } from './types'

/**
 * The format this source reads, the contract's `GEOMETRY`: open.ts dispatches on it and exports it
 * (defined here, as open.ts imports this module).
 */
export const GEOMETRY = 'geometry/1'

export interface GeometrySourceOptions {
  /** The fetch of every request of the store (to count, authenticate or remap them). */
  fetch?: RequestFetch | typeof fetch
  /** The root node as read before (openStore reads it to tell the kinds apart): not read again. */
  root?: RootNode
}

/** The root attribute `voxstrata` of a geometry/1 store, as far as the source relies on it. */
interface GeometryAttrs {
  format: string
  dimension: 2 | 3
  bounds_um: [[number, number, number], [number, number, number]]
  sources: { id: string; kind: string }[]
  params?: Record<string, { values?: Record<string, { value?: unknown }> }>
}

/** A graph of the store (`graphs/<id>`): its geometry, and the paths of its data by name. */
interface Graph {
  tree: string
  position: Float64Array
  nodes: Uint32Array
  radius: Float64Array
  edges: Map<string, string>
  nodeData: Map<string, string>
}

/**
 * A terminal set of the store (`points/<id>`): its positions, its labels (a code per terminal, the
 * index of its name in `names`) and its data by name.
 */
interface PointSet {
  id: string
  position: Float64Array
  codes: Uint8Array | Uint32Array
  names: string[]
  data: Map<string, string>
}

/** The edge and node arrays of a graph which are its geometry, not data. */
const GEOMETRY_ARRAYS = new Set(['edges/nodes', 'edges/radius_um', 'nodes/position'])

/**
 * Opens the geometry/1 store at `location` (its URL, relative to the page in a browser, its
 * folder, or a store the page holds). Rejects with a message naming the store where it is missing,
 * is not geometry/1, does not list what it holds, or its graphs and terminals do not fit together.
 */
export async function openGeometrySource(
  location: StoreLocation,
  options: GeometrySourceOptions = {},
): Promise<GeometrySource> {
  const reader = readerOf(location, options.fetch)
  const { href } = reader
  const fail: Fail = (message) => new Error(`the ${GEOMETRY} store at ${href}: ${message}`)
  const rootNode = options.root ?? (await readRoot(reader, `${GEOMETRY} store`))
  const attrs = geometryAttrs(rootNode, fail)

  let store: Store & { contents(): { path: string; kind: 'array' | 'group' }[] }
  try {
    store = await zarr.withConsolidatedMetadata(withRoot(reader.store, rootNode), {
      format: 'v3',
    })
  } catch (error) {
    throw fail(
      `its root lists no groups and arrays (consolidated metadata): import it again with this ` +
        `voxstrata (${String(error)})`,
    )
  }
  const root = zarr.root(store)
  const listed = store.contents()
  const groups = new Set(listed.filter((n) => n.kind === 'group').map((n) => n.path))
  const arrays = new Set(listed.filter((n) => n.kind === 'array').map((n) => n.path))
  /** The names of the groups right below `/<parent>`, sorted. */
  const below = (parent: string): string[] =>
    [...groups]
      .filter(
        (path) => path.startsWith(`/${parent}/`) && !path.slice(parent.length + 2).includes('/'),
      )
      .map((path) => path.slice(parent.length + 2))
      .sort()
  /** The data arrays right below `/<group>`, by name, but those named in `skip`. */
  const data = (group: string, skip: (name: string) => boolean): Map<string, string> => {
    const names = [...arrays]
      .filter(
        (path) => path.startsWith(`/${group}/`) && !path.slice(group.length + 2).includes('/'),
      )
      .map((path) => path.slice(group.length + 2))
      .filter((name) => !skip(name))
      .sort()
    return new Map(names.map((name) => [name, `${group}/${name}`]))
  }

  const graphs = await Promise.all(below('graphs').map((id) => readGraph(root, fail, id, data)))
  const sets = await Promise.all(
    below('points')
      .filter((id) => id.endsWith('.terminals'))
      .map((id) => readPointSet(root, fail, id, data)),
  )

  // the quantities, each of one unit over every graph or terminal set which has it
  const units = new Map<string, string>()
  const unitOf = async (key: string, path: string, length: number): Promise<void> => {
    const array = await open(root, fail, path, 'float64', [length])
    const unit = (array.attrs as { units?: unknown }).units
    if (typeof unit !== 'string') throw fail(`${path} has no attribute units`)
    const before = units.get(key)
    if (before !== undefined && before !== unit) {
      throw fail(`${path} is in ${unit}, ${key} elsewhere in ${before}`)
    }
    units.set(key, unit)
  }
  await Promise.all([
    ...graphs.flatMap((g) => [
      ...[...g.edges].map(([name, path]) => unitOf(`edges/${name}`, path, g.radius.length)),
      ...[...g.nodeData].map(([name, path]) =>
        unitOf(`nodes/${name}`, path, g.position.length / 3),
      ),
    ]),
    ...sets.flatMap((s) =>
      [...s.data].map(([name, path]) => unitOf(`points/${name}`, path, s.codes.length)),
    ),
  ])
  const quantitiesOn = (on: 'edges' | 'nodes' | 'points'): Quantity[] =>
    [...units]
      .filter(([key]) => key.startsWith(`${on}/`))
      .map(([key, unit]) => ({ key, name: key.slice(on.length + 1), on, unit }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const vessels = graphs.length > 0 ? vesselsOf(graphs) : undefined
  const quantities: Quantity[] = vessels
    ? [
        { key: 'radius', name: 'radius', on: 'radius', unit: 'um' },
        ...quantitiesOn('edges'),
        ...quantitiesOn('nodes'),
      ]
    : []
  const terminals =
    sets.length > 0
      ? terminalsOf(sets, vessels?.trees ?? [], quantitiesOn('points'), fail)
      : undefined

  /** The values of `key` per edge or terminal, read whole (no caller's signal: they are kept). */
  const read = async (key: string): Promise<Float64Array> => {
    if (key === 'radius' && vessels) return vessels.radius
    const [on, ...rest] = key.split('/')
    const name = rest.join('/')
    if (!units.has(key)) throw new Error(`${href} has no quantity ${key}`)
    if (on === 'points') {
      return concatenated(
        await Promise.all(sets.map((s) => readOr(root, fail, s.data.get(name), s.codes.length))),
      )
    }
    const per = await Promise.all(
      graphs.map(async (g) => {
        const E = g.radius.length
        if (on === 'edges') return readOr(root, fail, g.edges.get(name), E)
        const at = await readOr(root, fail, g.nodeData.get(name), g.position.length / 3)
        const means = new Float64Array(E)
        for (let e = 0; e < E; e++) {
          means[e] = ((at[g.nodes[2 * e] ?? 0] ?? NaN) + (at[g.nodes[2 * e + 1] ?? 0] ?? NaN)) / 2
        }
        return means
      }),
    )
    return concatenated(per)
  }
  const cache = new Map<string, Promise<Float64Array>>()
  let closed = false

  return {
    kind: 'geometry',
    href,
    title: titleOf(href),
    dimension: attrs.dimension,
    box: { min: [...attrs.bounds_um[0]], max: [...attrs.bounds_um[1]] },
    hull: hullOf(attrs),
    vessels,
    quantities,
    terminals,
    async values(key, signal) {
      if (closed) throw new Error(`${href} is closed`)
      signal?.throwIfAborted()
      let values = cache.get(key)
      if (!values) {
        values = read(key)
        cache.set(key, values)
        const kept = values
        kept.catch(() => {
          if (cache.get(key) === kept) cache.delete(key)
        })
      }
      const result = await values
      signal?.throwIfAborted()
      return result
    },
    close() {
      closed = true
      cache.clear()
    },
  }
}

/**
 * `store` with its root `zarr.json` answered from `root`, as read before: the listing is not
 * fetched a second time (the root of a large store is several MB).
 */
function withRoot(store: Store, root: RootNode): Store {
  const bytes = new TextEncoder().encode(JSON.stringify(root))
  const get: Store['get'] = (key, options) =>
    key === '/zarr.json' ? Promise.resolve(bytes) : store.get(key, options)
  // a sharded array reads its chunks by ranges, where the store reads them
  return store.getRange ? { get, getRange: store.getRange.bind(store) } : { get }
}

/** The root attribute `voxstrata`, checked to be geometry/1 as far as the source relies on it. */
function geometryAttrs(root: RootNode, fail: Fail): GeometryAttrs {
  const attrs = root.attributes.voxstrata as Partial<GeometryAttrs> | undefined
  if (attrs?.format !== GEOMETRY) {
    const found =
      attrs?.format === undefined ? 'no format' : `format ${JSON.stringify(attrs.format)}`
    throw fail(`${found}, not ${GEOMETRY}`)
  }
  const { dimension, bounds_um: bounds, sources } = attrs as Record<string, unknown>
  const corner = (c: unknown): boolean =>
    Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === 'number' && isFinite(x))
  if (
    (dimension !== 2 && dimension !== 3) ||
    !Array.isArray(bounds) ||
    bounds.length !== 2 ||
    !bounds.every(corner) ||
    !Array.isArray(sources)
  ) {
    throw fail(`the root attributes are not those of ${GEOMETRY}`)
  }
  return attrs as GeometryAttrs
}

/**
 * The hull the vessels fill: the box of the params `hull.lo.{x,y,z}` and `hull.hi.{x,y,z}` of the
 * first vessels source which has all six, undefined where none has.
 */
function hullOf(attrs: GeometryAttrs): Box3 | undefined {
  for (const { id, kind } of attrs.sources) {
    if (kind !== 'vessels') continue
    const values = attrs.params?.[id]?.values ?? {}
    const at = (name: string): number | undefined => {
      const value = values[name]?.value
      return typeof value === 'number' ? value : undefined
    }
    const corner = (side: 'lo' | 'hi') => ['x', 'y', 'z'].map((a) => at(`hull.${side}.${a}`))
    const [lo, hi] = [corner('lo'), corner('hi')]
    if ([...lo, ...hi].every((x) => x !== undefined)) {
      return {
        min: lo as [number, number, number],
        max: hi as [number, number, number],
      }
    }
  }
  return undefined
}

/** The graph `graphs/<id>`: its tree, its geometry, checked, and its data. */
async function readGraph(
  root: Root,
  fail: Fail,
  id: string,
  data: (group: string, skip: (name: string) => boolean) => Map<string, string>,
): Promise<Graph> {
  const base = `graphs/${id}`
  const group = await zarr.open.v3(root.resolve(base), { kind: 'group' })
  const { tree } = group.attrs as { tree?: unknown }
  if (typeof tree !== 'string' || tree === '') throw fail(`${base} has no attribute tree`)
  const [position, nodes, radius] = await Promise.all([
    whole(root, fail, `${base}/nodes/position`, 'float64', [null, 3]),
    whole(root, fail, `${base}/edges/nodes`, 'uint32', [null, 2]),
    whole(root, fail, `${base}/edges/radius_um`, 'float64', [null]),
  ])
  const N = position.length / 3
  const E = radius.length
  if (nodes.length !== 2 * E) {
    throw fail(`${base}: ${String(nodes.length / 2)} edges and ${String(E)} radii`)
  }
  const bad = nodes.findIndex((n) => n >= N)
  if (bad >= 0) {
    throw fail(
      `${base}/edges/nodes: edge ${String(Math.floor(bad / 2))} ends at node ` +
        `${String(nodes[bad])}, of ${String(N)} nodes`,
    )
  }
  const skip = (on: string) => (name: string) => GEOMETRY_ARRAYS.has(`${on}/${name}`)
  return {
    tree,
    position,
    nodes,
    radius,
    edges: data(`${base}/edges`, skip('edges')),
    nodeData: data(`${base}/nodes`, skip('nodes')),
  }
}

/** The arrays of a point set which are its geometry and labels, not data. */
const POINT_ARRAYS = new Set(['position', 'label'])

/**
 * The point set `points/<id>`: its positions and labels (`label`: a code per point, u8 or u32 with
 * the units `1`, the names in its attribute `label_names`), checked, and its data.
 */
async function readPointSet(
  root: Root,
  fail: Fail,
  id: string,
  data: (group: string, skip: (name: string) => boolean) => Map<string, string>,
): Promise<PointSet> {
  const base = `points/${id}`
  const path = `${base}/label`
  const [position, label] = await Promise.all([
    whole(root, fail, `${base}/position`, 'float64', [null, 3]),
    zarr.open.v3(root.resolve(path), { kind: 'array' }).catch((error: unknown) => {
      throw fail(`cannot open ${path}, the tree of each of its points: ${String(error)}`)
    }),
  ])
  const { label_names: names, units } = label.attrs as { label_names?: unknown; units?: unknown }
  if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) {
    throw fail(`${path} has no attribute label_names, the names of its codes`)
  }
  if (units !== '1') throw fail(`${path} has the units ${JSON.stringify(units)}, not "1"`)
  const P = position.length / 3
  const codes = await whole(root, fail, path, label.is('uint8') ? 'uint8' : 'uint32', [P])
  return { id, position, codes, names, data: data(base, (name) => POINT_ARRAYS.has(name)) }
}

/** The edges of every graph, in their order, each by its tree (the trees in their order). */
function vesselsOf(graphs: Graph[]): Vessels {
  const trees = [...new Set(graphs.map((g) => g.tree))]
  const n = graphs.reduce((sum, g) => sum + g.radius.length, 0)
  const start = new Float64Array(3 * n)
  const end = new Float64Array(3 * n)
  const radius = new Float64Array(n)
  const tree = new Uint32Array(n)
  let k = 0
  for (const g of graphs) {
    const t = trees.indexOf(g.tree)
    for (let e = 0; e < g.radius.length; e++, k++) {
      const a = 3 * (g.nodes[2 * e] ?? 0)
      const b = 3 * (g.nodes[2 * e + 1] ?? 0)
      start.set(g.position.subarray(a, a + 3), 3 * k)
      end.set(g.position.subarray(b, b + 3), 3 * k)
      radius[k] = g.radius[e] ?? NaN
      tree[k] = t
    }
  }
  return { start, end, radius, tree, trees }
}

/**
 * The terminals of every set, in their order, each by the tree its label names; a code past the
 * names, or a name of no tree, is refused.
 */
function terminalsOf(
  sets: PointSet[],
  trees: string[],
  quantities: Quantity[],
  fail: Fail,
): Terminals {
  const position = concatenated(sets.map((s) => s.position))
  const tree = new Uint32Array(position.length / 3)
  let k = 0
  for (const s of sets) {
    const treeOf = s.names.map((name) => trees.indexOf(name))
    for (const [p, code] of s.codes.entries()) {
      const t = treeOf[code]
      if (t === undefined) {
        throw fail(
          `points/${s.id}/label: terminal ${String(p)} has the code ${String(code)}, past its ` +
            `${String(s.names.length)} names`,
        )
      }
      if (t < 0) {
        throw fail(
          `points/${s.id}: terminal ${String(p)} has the label ${JSON.stringify(s.names[code])}, ` +
            `none of the trees ${trees.join(', ') || '(no graphs)'}`,
        )
      }
      tree[k++] = t
    }
  }
  return { position, tree, quantities }
}

/** The array `path` of `length` values, or NaN for each where the graph or set lacks it. */
async function readOr(
  root: Root,
  fail: Fail,
  path: string | undefined,
  length: number,
): Promise<Float64Array> {
  if (path === undefined) return new Float64Array(length).fill(NaN)
  return whole(root, fail, path, 'float64', [length])
}

/** The arrays one after the other. */
function concatenated(parts: Float64Array[]): Float64Array {
  const out = new Float64Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/**
 * The store's name in words: the last part of its URL or folder, `geometry.zarr` named by its
 * parent and a `.zarr` or `.geometry.zarr` suffix left out (`cube-quad-1000/geometry.zarr` is
 * "cube-quad-1000").
 */
function titleOf(href: string): string {
  const parts = href
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean)
  let name = parts.pop() ?? href
  if (name === 'geometry.zarr') name = parts.pop() ?? name
  return readable(name.replace(/(\.geometry)?\.zarr$/, ''))
}
