// The readers against the golden stores of the pinned @voxstrata/contract: every case of its
// manifest opens with the reader of its format, served by scripts/serve.ts as the viewer reads a
// store (a geometry/1 case through openStore, which opens either kind); the formats the viewer
// reads are the contract's result formats; and a golden store whose key or version drifted is
// refused, naming what it found.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FORMATS,
  GEOMETRY as CONTRACT_GEOMETRY,
  RESULT_FEM,
  RESULT_VOXEL,
} from '@voxstrata/contract'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { serve, type Served } from '../scripts/serve'
import { FORMATS_READ, GEOMETRY, openResult, openStore } from '../src/source/open'
import { copyGolden, goldenDir, type GoldenCase } from './golden'

interface Manifest {
  formats: string[]
  cases: { name: GoldenCase; formats: string[] }[]
}

const MANIFEST = JSON.parse(
  await readFile(fileURLToPath(import.meta.resolve('@voxstrata/contract/manifest.json')), 'utf8'),
) as Manifest

/** The parsed `zarr.json` at `path`. */
async function readJson(path: string): Promise<{ attributes: Record<string, unknown> }> {
  return JSON.parse(await readFile(path, 'utf8')) as { attributes: Record<string, unknown> }
}

/** The times of a study (study/1). */
interface Time {
  time: { outputs: number[] }
}

/**
 * The output times the study of the golden case `name` asked for: a result/4 store's record of
 * its run (`run/`) holds the study, a result/5 store's record (`voxstrata.provenance`) its settings.
 */
async function outputsOf(name: GoldenCase, format: string): Promise<number[]> {
  const store = join(goldenDir(name), 'result.zarr')
  if (format === RESULT_FEM) {
    const run = await readJson(join(store, 'run', 'zarr.json'))
    return (run.attributes.study as Time).time.outputs
  }
  const root = await readJson(join(store, 'zarr.json'))
  const voxstrata = root.attributes.voxstrata as { provenance: { settings: Time } }
  return voxstrata.provenance.settings.time.outputs
}

let dir: string
let server: Served

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'voxstrata-viewer-contract-'))
  server = await serve(dir)
})

afterAll(async () => {
  await server.close()
  await rm(dir, { recursive: true, force: true })
})

/** A served copy of the golden case `name`: the URL of its `result.zarr`. */
async function served(name: GoldenCase): Promise<string> {
  await copyGolden(name, dir)
  return `${server.url}${name}/result.zarr`
}

/** Rewrites the attributes of the root `zarr.json` of the copy of the case `name`. */
async function rewriteRoot(
  name: GoldenCase,
  change: (attributes: Record<string, unknown>) => void,
): Promise<void> {
  const file = join(dir, name, 'result.zarr', 'zarr.json')
  const root = await readJson(file)
  change(root.attributes)
  await writeFile(file, JSON.stringify(root))
}

/** The golden cases which hold a result store (result/4 or result/5). */
const RESULT_CASES = MANIFEST.cases.filter((c) => c.formats.some((f) => f.startsWith('result/')))

/** The golden cases which are a geometry store (geometry/1), the case's directory the store. */
const GEOMETRY_CASES = MANIFEST.cases.filter((c) => c.formats.includes(GEOMETRY))

describe('the readers against the golden stores', () => {
  test('every_golden_result_case_opens_with_its_reader', async () => {
    expect(RESULT_CASES.length).toBeGreaterThan(0)
    const golden = await Promise.all(
      RESULT_CASES.map(async (c) => ({ c, server: await serve(goldenDir(c.name)) })),
    )
    try {
      for (const { c, server: at } of golden) {
        const [format] = c.formats.filter((f) => f.startsWith('result/'))
        const source = await openResult(`${at.url}result.zarr`)
        expect(source.kind, c.name).toBe(format === RESULT_FEM ? 'store' : 'voxel')
        expect(source.times.length, c.name).toBe((await outputsOf(c.name, format ?? '')).length)
        expect(source.written(), c.name).toBe(source.times.length)
        expect(source.layers().length, c.name).toBeGreaterThan(0)
      }
    } finally {
      await Promise.all(golden.map(({ server: at }) => at.close()))
    }
  })

  test('every_golden_geometry_case_opens_as_a_geometry', async () => {
    expect(GEOMETRY_CASES.length).toBeGreaterThan(0)
    for (const c of GEOMETRY_CASES) {
      const at = await serve(goldenDir(c.name))
      try {
        const source = await openStore(at.url)
        expect(source.kind, c.name).toBe('geometry')
        if (source.kind === 'geometry') source.close()
      } finally {
        await at.close()
      }
    }
  })

  test('a_golden_geometry_store_is_no_result', async () => {
    const at = await serve(goldenDir('geometry-cube-quad'))
    try {
      await expect(openResult(at.url)).rejects.toThrow(
        `the store at ${at.url} is a geometry/1 store, not a result`,
      )
    } finally {
      await at.close()
    }
  })

  test('the_geometry_format_is_the_pinned_contract', () => {
    expect(GEOMETRY).toBe(CONTRACT_GEOMETRY)
    expect(MANIFEST.formats).toContain(GEOMETRY)
  })

  test('the_formats_read_equal_the_pinned_contract', () => {
    const results = MANIFEST.formats.filter((f) => f.startsWith('result/')).sort()
    expect([...FORMATS_READ].sort()).toEqual(results)
    // and the package's own constants, of which the manifest's formats are a part
    expect(FORMATS_READ).toContain(RESULT_FEM)
    expect(FORMATS_READ).toContain(RESULT_VOXEL)
    expect(FORMATS.filter((f) => f.startsWith('result/')).sort()).toEqual(results)
  })

  test('a_golden_store_with_a_renamed_key_is_refused', async () => {
    const url = await served('voxel-vessels')
    await rewriteRoot('voxel-vessels', (attributes) => {
      attributes.other = attributes.voxstrata
      delete attributes.voxstrata
    })
    await expect(openResult(url)).rejects.toThrow(
      /the store at .*voxel-vessels\/result\.zarr: no version, neither result\/4 nor result\/5/,
    )
  })

  test('a_golden_fem_store_with_another_version_is_refused', async () => {
    const url = await served('fem-2d-lobule')
    await rewriteRoot('fem-2d-lobule', (attributes) => {
      attributes.version = 'result/9'
    })
    await expect(openResult(url)).rejects.toThrow(
      /the store at .*fem-2d-lobule\/result\.zarr: version "result\/9"/,
    )
  })

  test('the_vessel_case_draws_its_trees', async () => {
    const source = await openResult(await served('fem-vessels'))
    if (source.kind === 'voxel') throw new Error('fem-vessels opened as a voxel store')
    const group = await readJson(join(goldenDir('fem-vessels'), 'result.zarr/vessels/zarr.json'))
    const vessels = source.vessels
    expect(vessels?.trees).toEqual(group.attributes.trees)
    const segments = vessels?.radius.length ?? 0
    expect(segments).toBeGreaterThan(0)
    expect(vessels?.start.length).toBe(3 * segments)
    expect(vessels?.end.length).toBe(3 * segments)
    expect(Math.max(...(vessels?.tree ?? []))).toBeLessThan(vessels?.trees.length ?? 0)
  })

  test('the_voxel_lobule_has_its_tags', async () => {
    const source = await openResult(await served('voxel-lobule'))
    if (source.kind !== 'voxel') throw new Error('voxel-lobule opened as a mesh store')
    const root = await readJson(join(goldenDir('voxel-lobule'), 'result.zarr/zarr.json'))
    const written = root.attributes.voxstrata as { tags: string[]; tag_kinds: string[] }
    expect(written.tags.length).toBeGreaterThan(0)
    // the names the shell offers to outline (ResultViewer.vue), with their kinds
    expect(source.meta.tags?.names).toEqual(written.tags)
    expect(source.meta.tags?.kinds).toEqual(written.tag_kinds)
  })
})
