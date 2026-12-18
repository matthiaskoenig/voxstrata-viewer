#!/usr/bin/env node
// The asset of a release of the viewer: the bundle of the live lobule demo, as
// `scripts/bundle.sh <site> lobule` leaves it in <site>/showcase/lobule (the page, the viewer's
// build in viewer/, the browser build of the pinned @voxstrata/wasm with its notices), packed as
// voxstrata-lobule-v<version>.tar.gz with its .sha256 beside it:
//
// - every entry under voxstrata/, the folder another project unpacks it into with one `tar -x`
//   (tui-lobule's scripts/assets.mjs);
// - voxstrata/versions.json: { "voxstrata-viewer": <version>, "voxstrata": <the pinned
//   @voxstrata/wasm> }, which says which simulator the bundle runs;
// - voxstrata/LICENSE: the viewer's (MIT); LICENSE-voxstrata, LICENSE-THIRD-PARTY and Mmg's texts
//   of @voxstrata/wasm come with the page;
// - deterministic: the entries sorted by name, mtime 0, uid and gid 0, the modes a+rX,u+w,go-w,
//   gzip without a name or time (the simulator's scripts/release/showcase.sh packs alike).
//
// It refuses a version which is not that of package.json, an installed @voxstrata/wasm
// (node_modules, which bundle.sh copies from) which is not the pinned one, and a page folder
// without one of PAGE_FILES.
//
// Usage: node scripts/release/pack.mjs <page dir> <version> <out dir>
// Needs: GNU tar. Usage errors exit 2, a refusal 1.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { isVersion } from './versions.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const USAGE = 'usage: node scripts/release/pack.mjs <page dir> <version> <out dir>'
/** The folder the archive unpacks into. */
export const FOLDER = 'voxstrata'
const WASM = '@voxstrata/wasm'
/**
 * What the bundle must hold, one file per part which can be missing on its own: the page, the
 * viewer, the glue and kernels of the live mode, voxstrata.wasm, sbmlsim-core's compiler and
 * mathlib, the cell model, and the notices of the browser build. Another project which unpacks it
 * (tui-lobule) asks for these by name: a bundle without one installs and then draws nothing.
 */
export const PAGE_FILES = [
  'index.html',
  'viewer/voxstrata-viewer.js',
  'voxstrata.mjs',
  'pool.mjs',
  'kernel-worker.mjs',
  'voxstrata.wasm',
  'sbmlsim-core/compile.mjs',
  'sbmlsim-core/kernel.mjs',
  'compiler.wasm',
  'mathlib.wasm',
  'spt_liver_cell.xml',
  'LICENSE-voxstrata',
  'LICENSE-THIRD-PARTY',
  'GPL-3.0.txt',
  'LGPL-3.0.txt',
]

/** The archive of `version`. */
export function archiveName(/** @type {string} */ version) {
  return `voxstrata-lobule-v${version}.tar.gz`
}

/** @param {string} file */
async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

/**
 * Packs the page folder `page` (a bundle of the lobule demo) as the asset of the release
 * `version` into `out`: the paths of the archive and of its .sha256.
 * @param {{ page: string, version: string, out: string }} options
 * @returns {Promise<{ archive: string, sha256: string }>}
 */
export async function packLobule({ page, version, out }) {
  if (!isVersion(version)) throw new Error(`${version} is not a version (X.Y.Z or X.Y.Z-rc.N)`)
  const manifest = await readJson(join(ROOT, 'package.json'))
  if (version !== manifest.version) {
    throw new Error(`the version ${version} is not that of package.json (${manifest.version})`)
  }
  const pinned = manifest.dependencies?.[WASM]
  if (typeof pinned !== 'string') throw new Error(`package.json pins no ${WASM}`)
  const installed = (await readJson(join(ROOT, 'node_modules', WASM, 'package.json'))).version
  if (installed !== pinned) {
    throw new Error(`the installed ${WASM} is ${installed}, not the pinned ${pinned}: run npm ci`)
  }
  const missing = PAGE_FILES.filter((file) => !existsSync(join(page, file)))
  if (missing.length > 0) {
    throw new Error(
      `the page ${page} lacks ${missing.join(', ')}: run scripts/bundle.sh <site> lobule`,
    )
  }

  const staging = await mkdtemp(join(tmpdir(), 'voxstrata-lobule-'))
  try {
    const folder = join(staging, FOLDER)
    await cp(page, folder, { recursive: true })
    await cp(join(ROOT, 'LICENSE'), join(folder, 'LICENSE'))
    const versions = { 'voxstrata-viewer': version, voxstrata: pinned }
    await writeFile(join(folder, 'versions.json'), `${JSON.stringify(versions, null, 2)}\n`)
    const tar = spawnSync(
      'tar',
      [
        '--sort=name',
        '--mtime=@0',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '--mode=a+rX,u+w,go-w',
        '--format=gnu',
        '-cf',
        '-',
        '-C',
        staging,
        FOLDER,
      ],
      { maxBuffer: 2 ** 31 - 1 },
    )
    if (tar.status !== 0) throw new Error(`tar: ${String(tar.stderr) || String(tar.error)}`)
    // node's gzip header carries no name and the time 0
    const bytes = gzipSync(tar.stdout, { level: 9 })
    await mkdir(out, { recursive: true })
    const name = archiveName(version)
    const archive = join(out, name)
    const sha256 = `${archive}.sha256`
    await writeFile(archive, bytes)
    const sum = createHash('sha256').update(bytes).digest('hex')
    await writeFile(sha256, `${sum}  ${name}\n`)
    return { archive, sha256 }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function main(argv) {
  const [page, version, out, ...rest] = argv
  if (page === undefined || version === undefined || out === undefined || rest.length > 0) {
    console.error(USAGE)
    return 2
  }
  try {
    const packed = await packLobule({ page: resolve(page), version, out: resolve(out) })
    console.log(`${packed.archive}\n${packed.sha256}`)
    return 0
  } catch (error) {
    console.error(`pack.mjs: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2))
}
