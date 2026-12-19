// The showcase's stores (showcase.lock.json) and their download (scripts/showcase.mjs): each store
// of the site's pages is pinned by its URL and sha256 among the simulator's release assets, in a
// format the viewer reads, at the simulator the viewer pins; the script fetches each into
// `<out>/<page>/<name>/result.zarr`, from the release's showcase archive or from a store's own
// tar, and refuses one whose bytes or format differ from its pin, naming it.
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { serve, type Served } from '../scripts/serve'
import { FORMATS_READ, GEOMETRY } from '../src/source/open'
import { goldenDir } from './golden'

interface LockStore {
  page: string
  name: string
  url: string
  sha256: string
  format: string
}
interface Lock {
  voxstrata: string
  stores: LockStore[]
}

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/showcase.mjs')
const LOCK = JSON.parse(await readFile(join(ROOT, 'showcase.lock.json'), 'utf8')) as Lock
const PACKAGE = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
}
/** The pages which show a store of the showcase. */
const PAGES = ['app', 'app3d', 'vessels', 'voxel', 'trees']

describe('the showcase lock', () => {
  test('every_showcase_store_is_in_a_format_the_viewer_reads', () => {
    expect(LOCK.stores.length).toBeGreaterThan(0)
    for (const store of LOCK.stores) {
      expect([...FORMATS_READ, GEOMETRY] as readonly string[], store.name).toContain(store.format)
    }
  })

  test('the_lock_names_the_pinned_simulator', () => {
    expect(LOCK.voxstrata).toBe(PACKAGE.dependencies['@voxstrata/wasm'])
  })

  test('every_page_has_a_store', () => {
    for (const page of PAGES) {
      expect(
        LOCK.stores.some((store) => store.page === page),
        page,
      ).toBe(true)
    }
    for (const store of LOCK.stores) expect(PAGES).toContain(store.page)
  })

  test('every_store_is_pinned_by_its_url_and_sha256', () => {
    const names = new Set<string>()
    for (const store of LOCK.stores) {
      // an asset of a release by its tag: `latest/download` would follow whatever is released next
      expect(store.url, store.name).toMatch(
        /^https:\/\/github\.com\/matthiaskoenig\/voxstrata\/releases\/download\/[^/]+\/[^/]+$/,
      )
      expect(store.url.split('/')[7], `${store.name}: the release's tag`).not.toBe('latest')
      expect(store.sha256, store.name).toMatch(/^[0-9a-f]{64}$/)
      expect(store.name, store.name).toMatch(/^[a-z0-9][a-z0-9-]*$/)
      expect(names.has(`${store.page}/${store.name}`), store.name).toBe(false)
      names.add(`${store.page}/${store.name}`)
    }
    // the stores of the release's own archive come from the pinned simulator's release
    const archive = `/v${LOCK.voxstrata}/voxstrata-showcase-${LOCK.voxstrata}.tar`
    expect(LOCK.stores.filter((store) => store.url.endsWith(archive)).length).toBeGreaterThan(0)
  })
})

describe('scripts/showcase.mjs', () => {
  let dir: string
  let served: Served
  /** The tars the server holds, by name: their sha256. */
  const sums = new Map<string, string>()

  /** Writes the tar `name` into the served folder from `-C from` and `entries`: its sha256. */
  async function pack(name: string, from: string, entries: string[]): Promise<void> {
    execFileSync('tar', ['-cf', join(dir, 'served', name), '-C', from, ...entries])
    const bytes = await readFile(join(dir, 'served', name))
    sums.set(name, createHash('sha256').update(bytes).digest('hex'))
  }

  beforeAll(async () => {
    const root = process.env.TMPDIR
    dir = await mkdtemp(
      join(root !== undefined && root !== '' ? root : tmpdir(), 'voxstrata-viewer-showcase-'),
    )
    await mkdir(join(dir, 'served'))
    // a release's archive: each store as <name>.result.zarr.tar beside its manifest
    const contents = join(dir, 'archive')
    await mkdir(contents)
    execFileSync('tar', [
      '-cf',
      join(contents, 'lobule-2d.result.zarr.tar'),
      '-C',
      goldenDir('fem-2d-lobule'),
      'result.zarr',
    ])
    execFileSync('tar', [
      '-cf',
      join(contents, 'voxel-bile.result.zarr.tar'),
      '-C',
      goldenDir('voxel-vessels'),
      'result.zarr',
    ])
    await writeFile(join(contents, 'manifest.json'), '{}')
    await pack('voxstrata-showcase-9.9.9.tar', contents, [
      'lobule-2d.result.zarr.tar',
      'manifest.json',
      'voxel-bile.result.zarr.tar',
    ])
    // a store's own tar, as a prerelease of an example holds it
    await pack('vessels.result.zarr.tar', goldenDir('fem-vessels'), ['result.zarr'])
    // a geometry store's own tar, and a showcase archive holding one: the golden store is the
    // folder geometry.zarr
    const geometries = join(dir, 'geometries')
    await cp(goldenDir('geometry-cube-quad'), join(geometries, 'geometry.zarr'), {
      recursive: true,
    })
    await pack('trees.geometry.zarr.tar', geometries, ['geometry.zarr'])
    const archived = join(dir, 'archived')
    await mkdir(archived)
    execFileSync('tar', [
      '-cf',
      join(archived, 'cube-quad-10.geometry.zarr.tar'),
      '-C',
      geometries,
      'geometry.zarr',
    ])
    await writeFile(join(archived, 'manifest.json'), '{}')
    await pack('geometries-showcase.tar', archived, [
      'cube-quad-10.geometry.zarr.tar',
      'manifest.json',
    ])
    // the same as a tar of `.` lists them: every member under `./`
    const dotted = join(dir, 'dotted')
    await mkdir(dotted)
    execFileSync('tar', [
      '-cf',
      join(dotted, 'voxel-bile.result.zarr.tar'),
      '-C',
      goldenDir('voxel-vessels'),
      './result.zarr',
    ])
    await writeFile(join(dotted, 'manifest.json'), '{}')
    await pack('dotted-showcase.tar', dotted, ['./manifest.json', './voxel-bile.result.zarr.tar'])
    // stores whose tars would write outside the folder they unpack in: a symbolic link, a hard
    // link, a member with `..`
    const bad = join(dir, 'bad')
    await mkdir(join(bad, 'result.zarr'), { recursive: true })
    await writeFile(join(bad, 'result.zarr', 'zarr.json'), '{}')
    await writeFile(join(bad, 'outside'), 'outside')
    await symlink('/etc/passwd', join(bad, 'result.zarr', 'link'))
    await pack('symlink.tar', bad, ['result.zarr'])
    await rm(join(bad, 'result.zarr', 'link'))
    await link(join(bad, 'outside'), join(bad, 'result.zarr', 'hard'))
    await pack('hardlink.tar', bad, ['result.zarr/zarr.json', 'result.zarr/hard', 'outside'])
    await rm(join(bad, 'result.zarr', 'hard'))
    execFileSync('tar', [
      '-cPf',
      join(dir, 'served', 'dotdot.tar'),
      '-C',
      bad,
      'result.zarr/zarr.json',
      'result.zarr/../outside',
    ])
    sums.set(
      'dotdot.tar',
      createHash('sha256')
        .update(await readFile(join(dir, 'served', 'dotdot.tar')))
        .digest('hex'),
    )
    served = await serve(join(dir, 'served'))
  })

  afterAll(async () => {
    await served.close()
    await rm(dir, { recursive: true, force: true })
  })

  /** Runs the script into `out` on the lock of `stores`: its exit code and its error output. */
  async function showcase(
    out: string,
    stores: LockStore[],
  ): Promise<{ status: number | null; stderr: string }> {
    const lock = join(dir, `${out}.lock.json`)
    await writeFile(lock, JSON.stringify({ voxstrata: '9.9.9', stores }))
    // in a child process of its own, waited for without blocking: the store's server is this one
    return new Promise((done) => {
      execFile(
        'node',
        [SCRIPT, join(dir, out), lock],
        { timeout: 60_000 },
        (error, _out, stderr) => {
          done({
            status: error ? (error.code === undefined ? null : Number(error.code)) : 0,
            stderr,
          })
        },
      )
    })
  }

  /** The lock's entry of the served tar `file`, as `page`'s store `name` in `format`. */
  function entry(page: string, name: string, file: string, format: string): LockStore {
    return { page, name, url: `${served.url}${file}`, sha256: sums.get(file) ?? '', format }
  }

  test('each_store_is_unpacked_into_its_page', async () => {
    const archive = 'voxstrata-showcase-9.9.9.tar'
    const { status, stderr } = await showcase('out', [
      entry('app', 'lobule-2d', archive, 'result/4'),
      entry('voxel', 'voxel-bile', archive, 'result/5'),
      entry('vessels', 'vessels', 'vessels.result.zarr.tar', 'result/4'),
    ])
    expect(stderr).toBe('')
    expect(status).toBe(0)
    for (const [page, name, golden] of [
      ['app', 'lobule-2d', 'fem-2d-lobule'],
      ['voxel', 'voxel-bile', 'voxel-vessels'],
      ['vessels', 'vessels', 'fem-vessels'],
    ] as const) {
      const store = join(dir, 'out', page, name, 'result.zarr')
      expect(await readFile(join(store, 'zarr.json'), 'utf8')).toBe(
        await readFile(join(goldenDir(golden), 'result.zarr/zarr.json'), 'utf8'),
      )
    }
    // nothing but the stores is left in the folder
    expect(existsSync(join(dir, 'out', archive))).toBe(false)
  })

  test('a_geometry_store_is_unpacked_as_geometry_zarr_from_its_tar_and_from_an_archive', async () => {
    const { status, stderr } = await showcase('geometry', [
      entry('trees', 'cube-quad-1000', 'trees.geometry.zarr.tar', 'geometry/1'),
      entry('trees', 'cube-quad-10', 'geometries-showcase.tar', 'geometry/1'),
    ])
    expect(stderr).toBe('')
    expect(status).toBe(0)
    const golden = await readFile(join(goldenDir('geometry-cube-quad'), 'zarr.json'), 'utf8')
    for (const name of ['cube-quad-1000', 'cube-quad-10']) {
      const store = join(dir, 'geometry', 'trees', name)
      expect(await readFile(join(store, 'geometry.zarr', 'zarr.json'), 'utf8')).toBe(golden)
      expect(existsSync(join(store, 'result.zarr'))).toBe(false)
    }
  })

  test('a_geometry_store_in_another_format_than_its_pin_is_refused_by_name', async () => {
    const { status, stderr } = await showcase('geometry-format', [
      entry('trees', 'cube-quad-10', 'trees.geometry.zarr.tar', 'result/4'),
    ])
    expect(status).toBe(1)
    expect(stderr).toContain('trees/cube-quad-10')
    expect(stderr).toContain('geometry/1')
  })

  test('a_store_whose_bytes_differ_from_its_pin_is_refused_by_name', async () => {
    const vessels = entry('vessels', 'vessels', 'vessels.result.zarr.tar', 'result/4')
    const { status, stderr } = await showcase('bytes', [{ ...vessels, sha256: '0'.repeat(64) }])
    expect(status).not.toBe(0)
    expect(stderr).toContain('vessels/vessels')
    expect(stderr).toContain('sha256')
    expect(existsSync(join(dir, 'bytes', 'vessels', 'vessels', 'result.zarr'))).toBe(false)
  })

  test('a_store_in_another_format_than_its_pin_is_refused_by_name', async () => {
    const vessels = entry('vessels', 'vessels', 'vessels.result.zarr.tar', 'result/5')
    const { status, stderr } = await showcase('format', [vessels])
    expect(status).not.toBe(0)
    expect(stderr).toContain('vessels/vessels')
    expect(stderr).toContain('result/4')
  })

  test('a_tar_whose_members_are_listed_under_dot_slash_unpacks_alike', async () => {
    const { status, stderr } = await showcase('dotted', [
      entry('voxel', 'voxel-bile', 'dotted-showcase.tar', 'result/5'),
    ])
    expect(stderr).toBe('')
    expect(status).toBe(0)
    expect(
      await readFile(
        join(dir, 'dotted', 'voxel', 'voxel-bile', 'result.zarr', 'zarr.json'),
        'utf8',
      ),
    ).toBe(await readFile(join(goldenDir('voxel-vessels'), 'result.zarr/zarr.json'), 'utf8'))
  })

  for (const [file, says] of [
    ['symlink.tar', 'no regular file or directory'],
    ['hardlink.tar', 'no regular file or directory'],
    ['dotdot.tar', 'a path outside the folder'],
  ] as const) {
    test(`a_store_whose_tar_would_write_outside_its_folder_is_refused: ${file}`, async () => {
      const out = file.replace('.tar', '')
      const { status, stderr } = await showcase(out, [entry('app', 'bad', file, 'result/4')])
      expect(status).toBe(1)
      expect(stderr).toContain('app/bad')
      expect(stderr).toContain(says)
      expect(existsSync(join(dir, out, 'app', 'bad'))).toBe(false)
      expect(existsSync(join(dir, out, 'outside'))).toBe(false)
    })
  }
})
