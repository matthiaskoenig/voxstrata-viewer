#!/usr/bin/env node
// The asset of a release of the viewer: the bundle of the live lobule demo, as
// `scripts/bundle.sh <site> lobule` leaves it in <site>/showcase/lobule (the page, the viewer's
// build in viewer/, the browser build of the pinned @voxstrata/wasm with its notices), packed as
// voxstrata-lobule-v<version>.tar.gz with its .sha256 beside it:
//
// - every entry under voxstrata/, the folder another project unpacks it into with one `tar -x`
//   (tui-lobule's scripts/assets.mjs);
// - a page of its own: what the page loads from the site outside its folder (SITE_FILES: the
//   colour scheme and styles of the viewer's pages, ../page.js and ../page.css, and the viewer's
//   icons of ../../assets/brand/voxstrata-viewer) comes along as page.js, page.css and brand/, and
//   the archive's index.html links those; a link to another page of the site (the demo's about
//   page) points to the site (zensical.toml's site_url). Every relative link of the archive's
//   index.html, its styles and its web manifest must name a file in it, else it is refused;
// - voxstrata/versions.json: { "voxstrata-viewer": <version>, "voxstrata": <the pinned
//   @voxstrata/wasm> }, which says which simulator the bundle runs;
// - voxstrata/LICENSE: the viewer's (MIT); LICENSE-voxstrata, LICENSE-THIRD-PARTY and Mmg's texts
//   of @voxstrata/wasm come with the page;
// - deterministic: the entries sorted by name, mtime 0, uid and gid 0, the modes a+rX,u+w,go-w,
//   gzip without a name or time (the simulator's scripts/release/showcase.sh packs alike).
//
// It refuses a version which is not that of package.json, an installed @voxstrata/wasm
// (node_modules, which bundle.sh copies from) which is not the pinned one, a page folder (or its
// site) without one of PAGE_FILES, and a link of the archive's page to a file it lacks.
//
// Usage: node scripts/release/pack.mjs <page dir> <version> <out dir>
// Needs: GNU tar. Usage errors exit 2, a refusal 1.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { isVersion } from './versions.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const USAGE = 'usage: node scripts/release/pack.mjs <page dir> <version> <out dir>'
/** The folder the archive unpacks into. */
export const FOLDER = 'voxstrata'
const WASM = '@voxstrata/wasm'
/** Where the page lives on the site, as the site's links of the page resolve. */
const PAGE_PATH = 'showcase/lobule/'
/**
 * The files of the site which the page loads from outside its folder, by their path in the
 * archive: their path from the page folder, where scripts/bundle.sh puts them (the colour scheme
 * and styles of the viewer's pages, the viewer's icons with those its web manifest names).
 * @type {Readonly<Record<string, string>>}
 */
export const SITE_FILES = {
  'page.js': '../page.js',
  'page.css': '../page.css',
  'brand/favicon.ico': '../../assets/brand/voxstrata-viewer/favicon.ico',
  'brand/favicon.svg': '../../assets/brand/voxstrata-viewer/favicon.svg',
  'brand/apple-touch-icon.png': '../../assets/brand/voxstrata-viewer/apple-touch-icon.png',
  'brand/site.webmanifest': '../../assets/brand/voxstrata-viewer/site.webmanifest',
  'brand/android-chrome-192x192.png':
    '../../assets/brand/voxstrata-viewer/android-chrome-192x192.png',
  'brand/android-chrome-512x512.png':
    '../../assets/brand/voxstrata-viewer/android-chrome-512x512.png',
}
/**
 * What the bundle must hold, one file per part which can be missing on its own: the page, the
 * viewer, the page's simulation worker and service worker, the glue and kernels of the live mode,
 * voxstrata.wasm, sbmlsim-core's compiler and mathlib, the cell model, the notices of the browser
 * build, and the page's styles and icons of the site (SITE_FILES). Another project which unpacks
 * it (tui-lobule) asks for these by name: a bundle without one installs and then draws nothing.
 */
export const PAGE_FILES = [
  'index.html',
  'viewer/voxstrata-viewer.js',
  'worker.mjs',
  'coi.js',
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
  ...Object.keys(SITE_FILES),
]

/** The path of `file` of PAGE_FILES from the page folder: SITE_FILES' for a file of the site. */
function source(/** @type {string} */ file) {
  return SITE_FILES[file] ?? file
}

/** The address of the site, zensical.toml's site_url, ending in /. */
async function siteUrl() {
  const config = await readFile(join(ROOT, 'zensical.toml'), 'utf8')
  const url = /^site_url\s*=\s*"([^"]+)"/m.exec(config)?.[1]
  if (url === undefined) throw new Error('zensical.toml has no site_url')
  return url.endsWith('/') ? url : `${url}/`
}

/** HTML outside its comments, each comment kept as it is. */
const COMMENT = /<!--[\s\S]*?-->/g
/** An attribute href or src of a tag, its value quoted. */
const LINK = /(\s(?:href|src)\s*=\s*)(["'])(.*?)\2/gi

/**
 * `html` with `rewrite` of the value of each href and src outside its comments.
 * @param {string} html
 * @param {(value: string) => string} rewrite
 */
function rewriteLinks(html, rewrite) {
  /** @param {string} markup */
  const links = (markup) =>
    markup.replace(LINK, (_, attr, quote, value) => attr + quote + rewrite(value) + quote)
  let out = ''
  let at = 0
  for (const comment of html.matchAll(COMMENT)) {
    out += links(html.slice(at, comment.index)) + comment[0]
    at = comment.index + comment[0].length
  }
  return out + links(html.slice(at))
}

/**
 * The archive's index.html of the page's `html`: a link to a file of SITE_FILES names its copy, a
 * link to anything else of the site outside the page folder is the address there, `pageUrl`
 * resolving it; the rest stays as it is.
 * @param {string} html
 * @param {string} pageUrl
 */
function standalone(html, pageUrl) {
  const copies = new Map(
    Object.entries(SITE_FILES).map(([file, path]) => [new URL(path, pageUrl).href, file]),
  )
  const site = new URL('../../', pageUrl)
  return rewriteLinks(html, (value) => {
    if (value === '' || value.startsWith('#')) return value
    const url = new URL(value, pageUrl)
    if (url.href.startsWith(pageUrl)) return value
    const copy = copies.get(url.href)
    if (copy !== undefined) return copy
    return url.href.startsWith(site.href) ? url.href : value
  })
}

/**
 * The relative links of `file`, its text `text`: href and src of HTML outside comments, url() and
 * @import of CSS, the icons of a web manifest.
 * @param {string} file
 * @param {string} text
 * @returns {string[]}
 */
function relativeLinks(file, text) {
  /** @type {string[]} */
  let links = []
  if (file.endsWith('.html')) {
    for (const match of text.replace(COMMENT, '').matchAll(LINK)) links.push(match[3] ?? '')
  } else if (file.endsWith('.css')) {
    const css = text.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const match of css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)) links.push(match[2] ?? '')
    for (const match of css.matchAll(/@import\s+(["'])(.*?)\1/g)) links.push(match[2] ?? '')
  } else if (file.endsWith('.webmanifest')) {
    const manifest = /** @type {{ icons?: { src: string }[] }} */ (JSON.parse(text))
    links = (manifest.icons ?? []).map((icon) => icon.src)
  }
  return links.filter(
    (link) => link !== '' && !link.startsWith('#') && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(link),
  )
}

/** The files under `dir`, by their path from it. */
async function files(/** @type {string} */ dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
}

/**
 * The links of the HTML, CSS and web manifests in `folder` which name no file in it, each as
 * `<file>: <link>`.
 * @param {string} folder
 */
async function brokenLinks(folder) {
  const all = new Set(await files(folder))
  /** @type {string[]} */
  const broken = []
  for (const file of [...all].sort()) {
    if (!/\.(html|css|webmanifest)$/.test(file)) continue
    for (const link of relativeLinks(file, await readFile(join(folder, file), 'utf8'))) {
      const path = decodeURIComponent(link.replace(/[?#].*$/, ''))
      const target = relative(folder, resolve(folder, dirname(file), path))
      const named = path.endsWith('/') ? join(target, 'index.html') : target
      if (target.startsWith('..') || !all.has(named)) broken.push(`${file}: ${link}`)
    }
  }
  return broken
}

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
  const missing = PAGE_FILES.map(source).filter((path) => !existsSync(join(page, path)))
  if (missing.length > 0) {
    throw new Error(
      `the page ${page} lacks ${missing.join(', ')}: run scripts/bundle.sh <site> lobule`,
    )
  }
  const pageUrl = new URL(PAGE_PATH, await siteUrl()).href

  const staging = await mkdtemp(join(tmpdir(), 'voxstrata-lobule-'))
  try {
    const folder = join(staging, FOLDER)
    await cp(page, folder, { recursive: true })
    for (const [file, path] of Object.entries(SITE_FILES)) {
      await mkdir(dirname(join(folder, file)), { recursive: true })
      await cp(join(page, path), join(folder, file))
    }
    const index = join(folder, 'index.html')
    await writeFile(index, standalone(await readFile(index, 'utf8'), pageUrl))
    const broken = await brokenLinks(folder)
    if (broken.length > 0) {
      throw new Error(`the archive's page links files it lacks: ${broken.join(', ')}`)
    }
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
