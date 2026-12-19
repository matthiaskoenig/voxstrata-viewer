// Opens a store by what it is: its root's zarr.json, read once, names it. A result/4 store
// (`version: 'result/4'`) opens as a mesh source (zarr.ts), a result/5 store of the voxel engine
// (`voxstrata.contract: 'result/5'`) as a voxel source (voxel.ts), and through openStore a
// geometry/1 store (`voxstrata.format: 'geometry/1'`) as a geometry source (geometry.ts); anything
// else is refused, naming what was found.
import { GEOMETRY, openGeometrySource } from './geometry'
import type { RequestFetch } from './index-fetch'
import {
  preVoxstrataContract,
  PRE_VOXSTRATA_REFUSED,
  readerOf,
  readRoot,
  type RootNode,
} from './location'
import type { ResultSource, StoreLocation, ViewerSource } from './types'
import { openVoxelSource } from './voxel'
import { openZarrResult } from './zarr'

export { PRE_VOXSTRATA_REFUSED }

/**
 * The formats of the stores the viewer reads, the mesh's and the voxel engine's: the result
 * formats of the pinned @voxstrata/contract (test/contract.test.ts).
 */
export const FORMATS_READ = ['result/4', 'result/5'] as const

const [MESH, VOXEL] = FORMATS_READ

/** The format of a geometry store (`voxstrata import`), the contract's `GEOMETRY`. */
export { GEOMETRY }

export interface OpenResultOptions {
  /** The fetch of every request of the store (to count, authenticate or remap them). */
  fetch?: RequestFetch | typeof fetch
}

/**
 * Opens the store at `location` (a URL, relative to the page, a folder or a readable) by its
 * format: a geometry/1 store as a geometry source, a result as `openResult` does.
 */
export async function openStore(
  location: StoreLocation,
  options: OpenResultOptions = {},
): Promise<ViewerSource> {
  const reader = readerOf(location, options.fetch)
  const root = await readRoot(reader, 'store')
  if (formatOf(root) === GEOMETRY) return openGeometrySource(location, { ...options, root })
  return resultOf(location, options, reader.href, root, `${MESH}, ${VOXEL} nor ${GEOMETRY}`)
}

/** Opens the result at `location` (a URL, relative to the page, a folder or a readable). */
export async function openResult(
  location: StoreLocation,
  options: OpenResultOptions = {},
): Promise<ResultSource> {
  const reader = readerOf(location, options.fetch)
  const root = await readRoot(reader, 'store')
  if (formatOf(root) === GEOMETRY) {
    throw new Error(`the store at ${reader.href} is a ${GEOMETRY} store, not a result`)
  }
  return resultOf(location, options, reader.href, root, `${MESH} nor ${VOXEL}`)
}

/** The `voxstrata.format` of a root (a geometry store's), undefined for none. */
function formatOf(root: RootNode): unknown {
  return (root.attributes.voxstrata as { format?: unknown } | undefined)?.format
}

/**
 * The result source of the store at `location` of the root `root`, or its refusal, which says it
 * is neither of the formats `read` (`result/4 nor result/5`).
 */
async function resultOf(
  location: StoreLocation,
  options: OpenResultOptions,
  href: string,
  root: RootNode,
  read: string,
): Promise<ResultSource> {
  const { version, voxstrata } = root.attributes as {
    version?: unknown
    voxstrata?: { contract?: unknown; format?: unknown }
  }
  if (version === MESH) return openZarrResult(location, { ...options, root })
  if (voxstrata?.contract === VOXEL) {
    return openVoxelSource(location, { ...options, root })
  }
  const before = preVoxstrataContract(root.attributes)
  if (before !== undefined) {
    throw new Error(`the store at ${href}: ${before}, ${PRE_VOXSTRATA_REFUSED}`)
  }
  const found =
    version !== undefined
      ? `version ${JSON.stringify(version)}`
      : voxstrata?.contract !== undefined
        ? `contract ${JSON.stringify(voxstrata.contract)}`
        : voxstrata?.format !== undefined
          ? `format ${JSON.stringify(voxstrata.format)}`
          : 'no version'
  const rerun = version === 'result/1' ? ': rerun it with this voxstrata' : ''
  throw new Error(`the store at ${href}: ${found}, neither ${read}${rerun}`)
}
