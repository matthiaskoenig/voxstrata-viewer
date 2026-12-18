// scripts/bundle.sh refuses the stores it cannot place before it builds anything: each
// `<name>=<result.zarr>` becomes the folder `<page>/<name>/`, so a name given twice would have the
// second store overwrite the first.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../scripts/bundle.sh', import.meta.url))

let dir: string

/** A folder that passes for a `result/5` store: its root's zarr.json alone. */
function voxelStore(name: string): string {
  const store = join(dir, name, 'result.zarr')
  mkdirSync(store, { recursive: true })
  writeFileSync(
    join(store, 'zarr.json'),
    JSON.stringify({ zarr_format: 3, node_type: 'group', attributes: { contract: 'result/5' } }),
  )
  return store
}

/** Runs the script on the voxel page with `stores`: its exit code and its error output. */
function bundle(...stores: string[]): { status: number | null; stderr: string } {
  const run = spawnSync('bash', [SCRIPT, join(dir, 'site'), 'voxel', ...stores], {
    encoding: 'utf8',
    timeout: 30_000,
  })
  return { status: run.status, stderr: run.stderr }
}

beforeEach(() => {
  // TMPDIR where it is set and not empty, else the system's
  const root = process.env.TMPDIR
  dir = mkdtempSync(
    join(root !== undefined && root !== '' ? root : tmpdir(), 'voxstrata-viewer-bundle-'),
  )
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('scripts/bundle.sh', () => {
  it('refuses_a_store_name_given_twice', () => {
    const a = voxelStore('a')
    const b = voxelStore('b')
    const run = bundle(`example=${a}`, `other=${a}`, `other=${b}`)
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('the store name other is given twice')
  })

  it('refuses_the_name_of_the_build', () => {
    const run = bundle(`example=${voxelStore('a')}`, `viewer=${voxelStore('b')}`)
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('nor viewer: viewer=')
  })
})
