#!/usr/bin/env node
// Fetches the stores of the showcase's pages, as showcase.lock.json pins them among the release
// assets of the simulator (matthiaskoenig/voxstrata), into <out dir>/<page>/<name>/result.zarr
// (geometry.zarr of a geometry store):
//
// - a store of the release's showcase archive (voxstrata-showcase-<version>.tar, which holds each
//   store as <name>.result.zarr.tar beside its manifest.json), or a store of its own tar (an
//   example's prerelease, which holds result.zarr), each URL downloaded once;
// - each download checked against its pinned sha256, and each store's format (the root's
//   attribute "version" of result/4, "voxstrata"."contract" of result/5, "voxstrata"."format" of
//   geometry/1) against its pinned one:
//   a store that differs fails the script, named <page>/<name>, and is not left in <out dir>, as
//   does a download which fails after its retries, named with its URL;
// - each tar listed before it is unpacked: regular files and directories only (no symbolic or hard
//   link, no device), no member absolute or with a `..` among its parts, so that nothing is
//   written outside the folder it is unpacked into; a member's leading `./` is no part of its name
//   (`./manifest.json` is `manifest.json`); unpacked without the owners and modes the tar names
//   (`--no-same-owner`, `--no-same-permissions`: root would otherwise take them over).
//
// scripts/bundle.sh then puts a store beside its page (`example=<out>/<page>/<name>/result.zarr`),
// and the site's end-to-end tests (e2e/site.spec.ts) read them through
// VOXSTRATA_VIEWER_SITE_<PAGE>_STORE.
//
// Usage: node scripts/showcase.mjs <out dir> [<lock>]   (the lock: showcase.lock.json by default)
// Needs: tar. Usage errors exit 2, a store that fails its pin 1.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = 'usage: node scripts/showcase.mjs <out dir> [<lock>]'
/** The attempts at a download, and the wait before the first retry (doubled for each). */
const ATTEMPTS = 5
const RETRY_MS = 5_000

/** A store that does not match its pin: the script ends naming it. */
class PinError extends Error {}

/** `tar` with `args`: its output; fails with `label` and tar's error. */
function tar(label, args) {
  const run = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.status !== 0) {
    throw new PinError(`${label}: tar ${args.join(' ')}: ${run.stderr || String(run.error)}`)
  }
  return run.stdout
}

/** The most redirects a download follows (a release asset: one, to its storage). */
const REDIRECTS = 5

/**
 * The response to a GET of `url`, its redirects followed. node:http rather than fetch: undici's
 * parser failed an assertion (`!this.paused`) on a socket closed while the file stream held it.
 */
function get(url, redirects = REDIRECTS) {
  const client = new URL(url).protocol === 'http:' ? http : https
  return new Promise((done, fail) => {
    client
      .get(url, (response) => {
        const status = response.statusCode ?? 0
        const location = response.headers.location
        if (status >= 300 && status < 400 && location !== undefined && redirects > 0) {
          response.resume()
          get(new URL(location, url).href, redirects - 1).then(done, fail)
        } else if (status !== 200) {
          response.resume()
          fail(new Error(`HTTP ${String(status)}`))
        } else {
          done(response)
        }
      })
      .on('error', fail)
  })
}

/** Downloads `url` to `file`, retried with back-off: the sha256 of its bytes. */
async function download(url, file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await get(url)
      const hash = createHash('sha256')
      const hashing = new Transform({
        transform(chunk, _encoding, done) {
          hash.update(chunk)
          done(null, chunk)
        },
      })
      await pipeline(response, hashing, createWriteStream(file))
      return hash.digest('hex')
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      if (attempt >= ATTEMPTS) throw new Error(`${url}: ${why}`, { cause: error })
      const ms = RETRY_MS * 2 ** (attempt - 1)
      console.error(`${url}: ${why}; again in ${String(ms / 1000)} s`)
      await new Promise((done) => setTimeout(done, ms))
    }
  }
}

/** The folders a store is unpacked as: a result's, a geometry's. */
const STORE_FOLDERS = ['result.zarr', 'geometry.zarr']

/**
 * The format of the store `store` (a result.zarr or geometry.zarr), as its root's attributes name
 * it: "voxstrata"."contract" of result/5, "voxstrata"."format" of geometry/1, "version" of
 * result/4.
 */
async function formatOf(store) {
  const root = JSON.parse(await readFile(join(store, 'zarr.json'), 'utf8'))
  const attributes = root.attributes ?? {}
  return attributes.voxstrata?.contract ?? attributes.voxstrata?.format ?? attributes.version
}

/** The options of every extraction: the owners and modes the tar names are not taken over. */
const EXTRACT = ['--no-same-owner', '--no-same-permissions']

/**
 * The members of the tar `file` (from `url`), by their names without a leading `./`: each the name
 * the tar lists it by. Fails with `label` where a member is no regular file or directory (a link
 * of either kind, a device), or where its name is absolute or has `..` among its parts.
 */
function members(label, file, url) {
  const lines = (args) =>
    tar(label, args)
      .split('\n')
      .filter((line) => line !== '')
  const names = lines(['-tf', file])
  const kinds = lines(['-tvf', file]).map((line) => line[0])
  if (kinds.length !== names.length) throw new PinError(`${label}: cannot list ${url}`)
  const out = new Map()
  names.forEach((listed, k) => {
    const name = listed.replace(/^(\.\/)+/, '')
    if (kinds[k] !== '-' && kinds[k] !== 'd') {
      throw new PinError(`${label}: ${url} holds ${listed}, which is no regular file or directory`)
    }
    if (name.startsWith('/') || name.split('/').includes('..')) {
      throw new PinError(
        `${label}: ${url} holds ${listed}, a path outside the folder it unpacks in`,
      )
    }
    out.set(name, listed)
  })
  return out
}

/**
 * Unpacks the result.zarr or geometry.zarr of the tar `file` (from `url`) into the folder `into`:
 * the tar's members checked first (`members`). The folder's name: the store's.
 */
function unpackStore(label, file, url, into) {
  const names = members(label, file, url)
  for (const folder of STORE_FOLDERS) {
    const listed = [...names].find(([name]) => name.startsWith(`${folder}/`))
    if (!listed) continue
    // the folder as the tar names it: `result.zarr` or `./result.zarr`
    const top = listed[1].slice(0, listed[1].length - listed[0].length) + folder
    tar(label, ['-xf', file, '-C', into, ...EXTRACT, top])
    return folder
  }
  throw new PinError(`${label}: no result.zarr or geometry.zarr in ${url}`)
}

/**
 * Unpacks the store `entry` from the tar `file` into the folder `into`: from
 * <name>.result.zarr.tar (or <name>.geometry.zarr.tar) of a showcase archive, or from the tar of
 * the store itself. The folder it unpacks as: result.zarr or geometry.zarr.
 */
async function unpack(entry, label, file, into, work) {
  const entries = members(label, file, entry.url)
  if (!entries.has('manifest.json')) return unpackStore(label, file, entry.url, into)
  const inners = STORE_FOLDERS.map((folder) => `${entry.name}.${folder}.tar`)
  const inner = inners.find((candidate) => entries.has(candidate))
  if (inner === undefined) throw new PinError(`${label}: no ${inners.join(' or ')} in ${entry.url}`)
  tar(label, ['-xf', file, '-C', work, ...EXTRACT, entries.get(inner)])
  try {
    return unpackStore(label, join(work, inner), `${inner} of ${entry.url}`, into)
  } finally {
    await rm(join(work, inner))
  }
}

async function main(args) {
  if (args.length < 1 || args.length > 2) {
    console.error(USAGE)
    return 2
  }
  const out = resolve(args[0])
  const lock = JSON.parse(
    await readFile(resolve(args[1] ?? join(ROOT, 'showcase.lock.json')), 'utf8'),
  )
  await mkdir(out, { recursive: true })
  const work = await mkdtemp(join(out, '.showcase-'))
  /** The downloads, by URL: the file and the sha256 of its bytes. */
  const downloads = new Map()
  try {
    for (const entry of lock.stores) {
      const label = `${entry.page}/${entry.name}`
      if (!/^[a-z0-9]+$/.test(entry.page) || !/^[a-z0-9][a-z0-9-]*$/.test(entry.name)) {
        throw new PinError(`${label}: not a page and a name of a-z, 0-9 and -`)
      }
      let got = downloads.get(entry.url)
      if (!got) {
        const file = join(work, `download-${String(downloads.size)}.tar`)
        console.log(`download ${entry.url}`)
        try {
          got = { file, sha256: await download(entry.url, file) }
        } catch (error) {
          // the store and the URL that failed, as a pin which differs is told
          throw new PinError(`${label}: ${error instanceof Error ? error.message : String(error)}`)
        }
        downloads.set(entry.url, got)
      }
      if (got.sha256 !== entry.sha256) {
        throw new PinError(
          `${label}: sha256 ${got.sha256} of ${entry.url}, not the pinned ${entry.sha256}`,
        )
      }
      const staged = join(work, 'store')
      await rm(staged, { recursive: true, force: true })
      await mkdir(staged)
      const folder = await unpack(entry, label, got.file, staged, work)
      const format = await formatOf(join(staged, folder))
      if (format !== entry.format) {
        throw new PinError(`${label}: a store of ${String(format)}, not the pinned ${entry.format}`)
      }
      const target = join(out, entry.page, entry.name)
      await rm(target, { recursive: true, force: true })
      await mkdir(dirname(target), { recursive: true })
      await rename(staged, target)
      console.log(`the store ${label} (${format}) in ${join(target, folder)}`)
    }
  } catch (error) {
    console.error(error instanceof PinError ? error.message : String(error))
    return 1
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return 0
}

process.exitCode = await main(process.argv.slice(2))
