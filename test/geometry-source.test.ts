// The geometry source against the golden geometry/1 store of the contract (the import of
// `Cube_quad_10`: four graphs of 22 nodes and 21 edges, 44 terminals), served over HTTP as the
// viewer reads a store: its graphs as the viewer's vessels, its data by quantity, its terminals by
// tree, its hull; and the stores it refuses.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import FileSystemStore from '@zarrita/storage/fs'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as zarr from 'zarrita'
import { serve, type Served } from '../scripts/serve'
import { openGeometrySource } from '../src/source/geometry'
import { GEOMETRY, openStore } from '../src/source/open'
import type { GeometrySource } from '../src/source/types'
import { copyGolden, goldenDir } from './golden'

const CASE = 'geometry-cube-quad'
const GRAPHS = ['trees.A', 'trees.B', 'trees.P', 'trees.V']

/** The whole float64 or uint32 array `path` of the golden store, read with zarrita. */
async function golden(path: string): Promise<Float64Array | Uint32Array> {
  const root = zarr.root(new FileSystemStore(goldenDir(CASE)))
  const array = await zarr.open.v3(root.resolve(path), { kind: 'array' })
  if (!array.is('float64') && !array.is('uint32')) throw new Error(`${path} is ${array.dtype}`)
  return (await zarr.get(array)).data
}

/** The root `zarr.json` of the store at `dir`. */
interface RootJson {
  attributes: { voxstrata: Record<string, unknown> }
  consolidated_metadata?: { metadata: Record<string, { attributes?: Record<string, unknown> }> }
}

async function readRootJson(dir: string): Promise<RootJson> {
  return JSON.parse(await readFile(join(dir, 'zarr.json'), 'utf8')) as RootJson
}

let dir: string
let server: Served
let source: GeometrySource

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'voxstrata-viewer-geometry-'))
  server = await serve(dir)
  await copyGolden(CASE, dir)
  const opened = await openStore(`${server.url}${CASE}/`)
  if (opened.kind !== 'geometry') throw new Error(`${CASE} opened as ${opened.kind}`)
  source = opened
})

afterAll(async () => {
  source.close()
  await server.close()
  await rm(dir, { recursive: true, force: true })
})

/** A served copy of the golden store named `name`, its root changed by `change`: its URL. */
async function changed(name: string, change: (root: RootJson) => void): Promise<string> {
  const copy = await copyGolden(CASE, join(dir, name))
  const root = await readRootJson(copy)
  change(root)
  await writeFile(join(copy, 'zarr.json'), JSON.stringify(root))
  return `${server.url}${name}/${CASE}/`
}

describe('the geometry source of the golden store', () => {
  test('it_opens_as_a_3d_geometry_named_by_its_folder', () => {
    expect(source.kind).toBe('geometry')
    expect(source.dimension).toBe(3)
    expect(source.title).toBe(CASE)
  })

  test('its_box_is_the_bounds_and_its_hull_the_box_of_the_params', async () => {
    const { voxstrata } = (await readRootJson(goldenDir(CASE))).attributes
    const [lo, hi] = voxstrata.bounds_um as [number, number, number][]
    expect(source.box).toEqual({ min: lo, max: hi })
    const values = (
      voxstrata.params as Record<string, { values: Record<string, { value: number }> }>
    ).trees?.values
    const at = (name: string): number => values?.[name]?.value ?? NaN
    expect(source.hull).toEqual({
      min: [at('hull.lo.x'), at('hull.lo.y'), at('hull.lo.z')],
      max: [at('hull.hi.x'), at('hull.hi.y'), at('hull.hi.z')],
    })
  })

  test('its_graphs_are_the_vessels_in_the_order_of_their_names', async () => {
    const vessels = source.vessels
    if (!vessels) throw new Error('no vessels')
    expect(vessels.trees).toEqual(['A', 'B', 'P', 'V'])
    expect(vessels.radius.length).toBe(84)
    expect(vessels.start.length).toBe(84 * 3)
    expect(vessels.end.length).toBe(84 * 3)
    let k = 0
    for (const [g, graph] of GRAPHS.entries()) {
      const position = await golden(`graphs/${graph}/nodes/position`)
      const nodes = await golden(`graphs/${graph}/edges/nodes`)
      const radius = await golden(`graphs/${graph}/edges/radius_um`)
      for (let e = 0; e < radius.length; e++, k++) {
        const [a, b] = [nodes[2 * e] ?? 0, nodes[2 * e + 1] ?? 0]
        expect([...vessels.start.subarray(3 * k, 3 * k + 3)]).toEqual([
          ...position.subarray(3 * a, 3 * a + 3),
        ])
        expect([...vessels.end.subarray(3 * k, 3 * k + 3)]).toEqual([
          ...position.subarray(3 * b, 3 * b + 3),
        ])
        expect(vessels.radius[k]).toBe(radius[e])
        expect(vessels.tree[k]).toBe(g)
      }
    }
    expect(k).toBe(84)
  })

  test('its_quantities_are_the_radius_and_the_data_of_the_edges_and_nodes', () => {
    const by = new Map(source.quantities.map((q) => [q.key, q]))
    expect(source.quantities[0]).toEqual({
      key: 'radius',
      name: 'radius',
      on: 'radius',
      unit: 'um',
    })
    expect(by.get('edges/flows')).toEqual({
      key: 'edges/flows',
      name: 'flows',
      on: 'edges',
      unit: 'um^3/s',
    })
    expect(by.get('nodes/pressures')).toEqual({
      key: 'nodes/pressures',
      name: 'pressures',
      on: 'nodes',
      unit: 'Pa',
    })
    // the geometry itself is no quantity
    for (const key of ['edges/nodes', 'edges/radius_um', 'nodes/position']) {
      expect(by.has(key), key).toBe(false)
    }
    expect(new Set(by.keys()).size).toBe(source.quantities.length)
  })

  test('an_edge_datum_is_one_value_per_edge_and_the_radius_the_radius', async () => {
    const flows = await source.values('edges/flows')
    const expected = (
      await Promise.all(GRAPHS.map((g) => golden(`graphs/${g}/edges/flows`)))
    ).flatMap((a) => [...a])
    expect([...flows]).toEqual(expected)
    expect(await source.values('radius')).toEqual(source.vessels?.radius)
  })

  test('a_node_datum_is_the_mean_of_the_two_nodes_of_each_edge', async () => {
    const pressures = await source.values('nodes/pressures')
    expect(pressures.length).toBe(84)
    let k = 0
    for (const graph of GRAPHS) {
      const nodes = await golden(`graphs/${graph}/edges/nodes`)
      const at = await golden(`graphs/${graph}/nodes/pressures`)
      for (let e = 0; e < nodes.length / 2; e++, k++) {
        const mean = ((at[nodes[2 * e] ?? 0] ?? 0) + (at[nodes[2 * e + 1] ?? 0] ?? 0)) / 2
        expect(pressures[k]).toBeCloseTo(mean, 9)
      }
    }
  })

  test('its_terminals_are_the_point_set_by_tree_with_their_data', async () => {
    const terminals = source.terminals
    if (!terminals) throw new Error('no terminals')
    expect(terminals.position.length).toBe(44 * 3)
    expect([...terminals.position]).toEqual([...(await golden('points/trees.terminals/position'))])
    // each by the tree its label names: a code per terminal, the names in `label_names`
    const root = await readRootJson(goldenDir(CASE))
    const listed = root.consolidated_metadata?.metadata
    expect(listed?.['points/trees.terminals']?.attributes).not.toHaveProperty('labels')
    const names = listed?.['points/trees.terminals/label']?.attributes?.label_names as string[]
    expect(names).toEqual(['A', 'B', 'P', 'V'])
    const label = zarr
      .root(new FileSystemStore(goldenDir(CASE)))
      .resolve('points/trees.terminals/label')
    const array = await zarr.open.v3(label, { kind: 'array' })
    if (!array.is('uint8')) throw new Error(`the labels are ${array.dtype}`)
    const labels = [...(await zarr.get(array)).data].map((code) => names[code])
    expect(labels).toHaveLength(44)
    expect([...terminals.tree].map((t) => source.vessels?.trees[t])).toEqual(labels)
    // the label is no datum of the terminals
    expect(terminals.quantities.map((q) => q.name)).not.toContain('label')
    expect(new Set(terminals.tree)).toEqual(new Set([0, 1, 2, 3]))
    // the design flows of the terminals, finite at each
    expect(terminals.quantities).toContainEqual({
      key: 'points/flow_scaled',
      name: 'flow_scaled',
      on: 'points',
      unit: 'um^3/s',
    })
    expect(terminals.quantities.map((q) => q.name)).not.toContain('flow')
    const flows = await source.values('points/flow_scaled')
    expect([...flows]).toEqual([...(await golden('points/trees.terminals/flow_scaled'))])
    // finite at the terminals of A, P and V; the biliary tree's carry none (NaN)
    const biliary = source.vessels?.trees.indexOf('B')
    for (const [k, t] of terminals.tree.entries()) {
      expect(Number.isFinite(flows[k]), `terminal ${String(k)}`).toBe(t !== biliary)
    }
  })

  test('a_quantity_is_read_once_and_an_unknown_one_is_refused', async () => {
    let requests = 0
    const counted = await openStore(`${server.url}${CASE}/`, {
      fetch: (request: Request) => {
        requests += 1
        return fetch(request)
      },
    })
    if (counted.kind !== 'geometry') throw new Error('not a geometry source')
    const first = await counted.values('edges/length')
    const after = requests
    expect(await counted.values('edges/length')).toBe(first)
    expect(requests).toBe(after)
    await expect(counted.values('edges/none')).rejects.toThrow(/has no quantity edges\/none/)
    counted.close()
    await expect(counted.values('edges/length')).rejects.toThrow(/closed/)
  })

  test('opening_asks_for_metadata_only_once_the_root', async () => {
    const asked: string[] = []
    const opened = await openStore(`${server.url}${CASE}/`, {
      fetch: (request: Request) => {
        asked.push(new URL(request.url).pathname)
        return fetch(request)
      },
    })
    if (opened.kind !== 'geometry') throw new Error('not a geometry source')
    opened.close()
    // the root's listing answers every other node: no zarr.json beside the root's, read once
    expect(asked.filter((path) => path.endsWith('zarr.json'))).toEqual([`/${CASE}/zarr.json`])
  })
})

describe('the geometry stores refused or empty', () => {
  test('another_format_is_refused_naming_it', async () => {
    const url = await changed('format', (root) => {
      root.attributes.voxstrata.format = 'geometry/9'
    })
    await expect(openGeometrySource(url)).rejects.toThrow(/format "geometry\/9", not geometry\/1/)
    await expect(openStore(url)).rejects.toThrow(
      /format "geometry\/9", neither result\/4, result\/5 nor geometry\/1$/,
    )
  })

  test('a_store_without_its_listing_is_refused', async () => {
    const url = await changed('unlisted', (root) => {
      delete root.consolidated_metadata
    })
    await expect(openStore(url)).rejects.toThrow(
      new RegExp(`the ${GEOMETRY} store at .*unlisted.*: its root lists no groups and arrays`),
    )
  })

  /** The names of the terminals' label codes of `root`, to change. */
  const labelNames = (root: RootJson) =>
    root.consolidated_metadata?.metadata['points/trees.terminals/label']?.attributes
      ?.label_names as string[]

  test('a_terminal_of_no_tree_is_refused_naming_its_label', async () => {
    const url = await changed('label', (root) => {
      labelNames(root)[2] = 'Q'
    })
    await expect(openStore(url)).rejects.toThrow(
      /terminal \d+ has the label "Q", none of the trees/,
    )
  })

  test('a_label_code_past_the_names_is_refused', async () => {
    // the venous terminals' code 3, of three names
    const url = await changed('code', (root) => {
      labelNames(root).pop()
    })
    await expect(openStore(url)).rejects.toThrow(
      /points\/trees\.terminals\/label: terminal \d+ has the code 3, past its 3 names/,
    )
  })

  test('a_terminal_set_without_the_names_of_its_labels_is_refused', async () => {
    const url = await changed('unnamed', (root) => {
      const label = root.consolidated_metadata?.metadata['points/trees.terminals/label']
      delete label?.attributes?.label_names
    })
    await expect(openStore(url)).rejects.toThrow(/label has no attribute label_names/)
  })

  test('a_store_without_graphs_and_points_has_no_vessels_and_no_terminals', async () => {
    const url = await changed('empty', (root) => {
      const listed = root.consolidated_metadata
      if (!listed) throw new Error('the golden store lists nothing')
      listed.metadata = Object.fromEntries(
        Object.entries(listed.metadata).filter(([key]) => !/^(graphs|points)\//.test(key)),
      )
    })
    for (const group of ['graphs', 'points']) {
      for (const name of await readdir(join(dir, 'empty', CASE, group))) {
        if (name !== 'zarr.json')
          await rm(join(dir, 'empty', CASE, group, name), { recursive: true })
      }
    }
    const empty = await openStore(url)
    if (empty.kind !== 'geometry') throw new Error('not a geometry source')
    expect(empty.vessels).toBeUndefined()
    expect(empty.terminals).toBeUndefined()
    expect(empty.quantities).toEqual([])
  })
})
