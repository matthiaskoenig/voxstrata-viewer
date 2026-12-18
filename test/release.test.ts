// The release of the viewer (docs/development.md, Releases): scripts/release/cut.sh cuts it
// locally (the version in package.json and its lock, the commit `release: v<version>` and the
// annotated tag, never a push), and the release workflow packs the bundle of the live lobule demo
// with packLobule of scripts/release/pack.mjs as voxstrata-lobule-v<version>.tar.gz, which unpacks
// into voxstrata/ with a versions.json naming the viewer's version and the pinned @voxstrata/wasm.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PAGE_FILES, SITE_FILES, packLobule } from '../scripts/release/pack.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

interface Package {
  version: string
  dependencies: Record<string, string>
}
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Package

let dir: string

beforeEach(() => {
  // TMPDIR where it is set and not empty, else the system's
  const root = process.env.TMPDIR
  dir = mkdtempSync(
    join(root !== undefined && root !== '' ? root : tmpdir(), 'voxstrata-viewer-release-'),
  )
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** git and npm without the user's or the system's configuration, under a fixed identity. */
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'release test',
  GIT_AUTHOR_EMAIL: 'release@example.invalid',
  GIT_COMMITTER_NAME: 'release test',
  GIT_COMMITTER_EMAIL: 'release@example.invalid',
  npm_config_update_notifier: 'false',
}

function run(cwd: string, command: string, ...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(command, args, { cwd, encoding: 'utf8', env: ENV, timeout: 60_000 })
}

function git(cwd: string, ...args: string[]): string {
  const done = run(cwd, 'git', ...args)
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`)
  return done.stdout.trim()
}

/**
 * A repository as cut.sh expects it, at version 0.1.0: the release scripts, a package.json without
 * dependencies and its lock, on main equal to the main of a bare origin beside it.
 */
function repository(): string {
  const repo = join(dir, 'repo')
  const origin = join(dir, 'origin.git')
  mkdirSync(join(repo, 'scripts', 'release'), { recursive: true })
  for (const file of ['cut.sh', 'versions.mjs']) {
    copyFileSync(join(ROOT, 'scripts', 'release', file), join(repo, 'scripts', 'release', file))
  }
  const manifest = { name: '@voxstrata/viewer', version: '0.1.0', private: true }
  writeFileSync(join(repo, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  const lock = {
    name: manifest.name,
    version: manifest.version,
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name: manifest.name, version: manifest.version } },
  }
  writeFileSync(join(repo, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`)
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', origin)
  git(repo, 'init', '--quiet', '--initial-branch=main')
  git(repo, 'add', '--all')
  git(repo, 'commit', '--quiet', '-m', 'start')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '--quiet', 'origin', 'main')
  return repo
}

function cut(repo: string, ...args: string[]): SpawnSyncReturns<string> {
  return run(repo, 'bash', join(repo, 'scripts', 'release', 'cut.sh'), ...args)
}

describe('scripts/release/cut.sh', () => {
  it('cut_refuses_a_version_unlike_semver', () => {
    const repo = repository()
    const head = git(repo, 'rev-parse', 'HEAD')
    for (const version of ['0.2', 'v0.2.0', '0.2.0-beta.1', '0.2.0-rc', '00.2.0', '0.2.0-rc.01']) {
      const done = cut(repo, version)
      expect(done.status, version).toBe(2)
      expect(done.stderr, version).toContain(`${version} is not a version (X.Y.Z or X.Y.Z-rc.N)`)
    }
    const usage = cut(repo)
    expect(usage.status).toBe(2)
    expect(usage.stderr).toContain('usage: cut.sh <version>')
    // nothing changed: the same commit, a clean tree, no tag
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(git(repo, 'tag', '--list')).toBe('')
  })

  it('cut_commits_and_tags_the_version_and_never_pushes', () => {
    const repo = repository()
    const done = cut(repo, '0.1.1-rc.1')
    expect(done.stderr).toBe('')
    expect(done.status).toBe(0)
    expect(done.stdout).toContain('git push origin main v0.1.1-rc.1')
    const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as Package
    expect(manifest.version).toBe('0.1.1-rc.1')
    const lock = JSON.parse(readFileSync(join(repo, 'package-lock.json'), 'utf8')) as {
      version: string
      packages: Record<string, { version: string }>
    }
    expect(lock.version).toBe('0.1.1-rc.1')
    expect(lock.packages['']?.version).toBe('0.1.1-rc.1')
    expect(git(repo, 'log', '-1', '--format=%s')).toBe('release: v0.1.1-rc.1')
    expect(git(repo, 'cat-file', '-t', 'v0.1.1-rc.1')).toBe('tag')
    expect(git(repo, 'rev-parse', 'v0.1.1-rc.1^{commit}')).toBe(git(repo, 'rev-parse', 'HEAD'))
    expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    // origin has neither the commit nor the tag
    expect(git(repo, 'ls-remote', '--tags', 'origin')).toBe('')
    expect(git(repo, 'rev-parse', 'origin/main')).toBe(git(repo, 'rev-parse', 'HEAD~1'))
    // a second cut of the same version is refused: the tag exists
    const again = cut(repo, '0.1.1-rc.1')
    expect(again.status).toBe(2)
  })

  it('cut_refuses_a_main_unlike_origin', () => {
    const repo = repository()
    writeFileSync(join(repo, 'note.txt'), 'a change\n')
    git(repo, 'add', 'note.txt')
    git(repo, 'commit', '--quiet', '-m', 'not pushed')
    const done = cut(repo, '0.1.1')
    expect(done.status).toBe(2)
    expect(done.stderr).toContain('main is not origin/main')
    expect(git(repo, 'tag', '--list')).toBe('')
  })
})

describe('scripts/release/pack.mjs', () => {
  /** The files of the site whose text the fixture copies: the page and what it links by text. */
  const REAL: Record<string, string> = {
    'index.html': 'docs/showcase/lobule/index.html',
    'page.js': 'docs/showcase/page.js',
    'page.css': 'docs/showcase/page.css',
    'brand/site.webmanifest': 'docs/assets/brand/voxstrata-viewer/site.webmanifest',
  }

  /**
   * A page folder in its site as scripts/bundle.sh leaves them, afresh, but for `without` (paths
   * in the archive): the page, its styles and its web manifest as in docs/, every other file a
   * line.
   */
  function page(...without: string[]): string {
    const site = join(dir, 'site')
    rmSync(site, { recursive: true, force: true })
    const folder = join(site, 'showcase', 'lobule')
    for (const file of PAGE_FILES.filter((file) => !without.includes(file))) {
      const path = join(folder, SITE_FILES[file] ?? file)
      mkdirSync(dirname(path), { recursive: true })
      const real = REAL[file]
      if (real === undefined) writeFileSync(path, `${file}\n`)
      else copyFileSync(join(ROOT, real), path)
    }
    return folder
  }

  /** The archive of `folder` unpacked: the path of its voxstrata/. */
  async function unpacked(folder: string): Promise<string> {
    const out = join(dir, 'out')
    const packed = await packLobule({ page: folder, version: PACKAGE.version, out })
    const into = join(dir, 'unpacked')
    mkdirSync(into)
    expect(run(out, 'tar', '-xzf', packed.archive, '-C', into).status).toBe(0)
    return join(into, 'voxstrata')
  }

  /** The values of the attributes href and src of `html`, but in its comments. */
  function links(html: string): string[] {
    const markup = html.replace(/<!--[\s\S]*?-->/g, '')
    return [...markup.matchAll(/\s(?:href|src)\s*=\s*(["'])(.*?)\1/gi)].map(
      (match) => match[2] ?? '',
    )
  }

  it('the_bundle_lists_its_versions', async () => {
    const out = join(dir, 'out')
    const packed = await packLobule({ page: page(), version: PACKAGE.version, out })
    const name = `voxstrata-lobule-v${PACKAGE.version}.tar.gz`
    expect(packed.archive).toBe(join(out, name))

    // every entry under voxstrata/
    const listed = run(out, 'tar', '-tzf', name)
    expect(listed.status).toBe(0)
    const entries = listed.stdout.trim().split('\n')
    expect(entries.filter((entry) => !entry.startsWith('voxstrata/'))).toEqual([])
    for (const file of [...PAGE_FILES, 'LICENSE', 'versions.json']) {
      expect(entries).toContain(`voxstrata/${file}`)
    }

    // versions.json: the viewer's version and the pinned @voxstrata/wasm
    const unpacked = join(dir, 'unpacked')
    mkdirSync(unpacked)
    expect(run(out, 'tar', '-xzf', name, '-C', unpacked).status).toBe(0)
    const versions = JSON.parse(
      readFileSync(join(unpacked, 'voxstrata', 'versions.json'), 'utf8'),
    ) as unknown
    expect(versions).toEqual({
      'voxstrata-viewer': PACKAGE.version,
      voxstrata: PACKAGE.dependencies['@voxstrata/wasm'],
    })

    // its sha256 beside it, as `sha256sum --check` reads it
    const sum = createHash('sha256').update(readFileSync(packed.archive)).digest('hex')
    expect(readFileSync(packed.sha256, 'utf8')).toBe(`${sum}  ${name}\n`)
    expect(run(out, 'sha256sum', '--check', '--strict', `${name}.sha256`).status).toBe(0)
  })

  it('the_bundle_is_the_same_bytes_when_packed_again', async () => {
    const folder = page()
    const first = await packLobule({ page: folder, version: PACKAGE.version, out: join(dir, 'a') })
    const second = await packLobule({ page: folder, version: PACKAGE.version, out: join(dir, 'b') })
    expect(readFileSync(second.archive).equals(readFileSync(first.archive))).toBe(true)
  })

  it('the_bundle_refuses_a_version_other_than_the_package', async () => {
    await expect(
      packLobule({ page: page(), version: '9.9.9', out: join(dir, 'out') }),
    ).rejects.toThrow(`the version 9.9.9 is not that of package.json (${PACKAGE.version})`)
  })

  it('the_bundle_refuses_a_page_without_a_part', async () => {
    await expect(
      packLobule({
        page: page('voxstrata.wasm', 'LICENSE-voxstrata'),
        version: PACKAGE.version,
        out: join(dir, 'out'),
      }),
    ).rejects.toThrow('lacks voxstrata.wasm, LICENSE-voxstrata: run scripts/bundle.sh')
    await expect(
      packLobule({
        page: page('page.css', 'brand/favicon.svg'),
        version: PACKAGE.version,
        out: join(dir, 'out'),
      }),
    ).rejects.toThrow(
      'lacks ../page.css, ../../assets/brand/voxstrata-viewer/favicon.svg: run scripts/bundle.sh',
    )
  })

  it('the_archived_page_links_only_files_it_holds', async () => {
    const folder = await unpacked(page())
    const html = readFileSync(join(folder, 'index.html'), 'utf8')
    const found = links(html)
    // what the site's page loads from above its folder comes along, the rest links the site
    expect(found).toEqual(
      expect.arrayContaining([
        'page.js',
        'page.css',
        'brand/favicon.ico',
        'brand/favicon.svg',
        'brand/apple-touch-icon.png',
        'brand/site.webmanifest',
        'viewer/voxstrata-viewer.js',
        'https://matthiaskoenig.github.io/voxstrata-viewer/showcase/lobule-demo/',
      ]),
    )
    const relativeLinks = found.filter((link) => !/^[a-z][a-z0-9+.-]*:/i.test(link))
    expect(relativeLinks.length).toBeGreaterThan(0)
    // the icons of the web manifest, beside it
    const manifest = JSON.parse(
      readFileSync(join(folder, 'brand', 'site.webmanifest'), 'utf8'),
    ) as {
      icons: { src: string }[]
    }
    const named = [...relativeLinks, ...manifest.icons.map((icon) => `brand/${icon.src}`)]
    for (const link of named) {
      const path = resolve(folder, link)
      expect(relative(folder, path).startsWith('..'), link).toBe(false)
      expect(existsSync(path) && statSync(path).isFile(), link).toBe(true)
    }
    // page.css and page.js load nothing by a relative path
    expect(readFileSync(join(folder, 'page.css'), 'utf8')).not.toMatch(/url\(|@import/)
    // the copies are the site's files
    for (const [file, real] of Object.entries(REAL).filter(([file]) => file !== 'index.html')) {
      expect(readFileSync(join(folder, file), 'utf8'), file).toBe(
        readFileSync(join(ROOT, real), 'utf8'),
      )
    }
  })

  it('the_bundle_refuses_a_page_which_links_a_file_it_lacks', async () => {
    const folder = page()
    const index = join(folder, 'index.html')
    const html = readFileSync(index, 'utf8')
    writeFileSync(index, html.replace('</head>', '<script src="extra.js"></script>\n</head>'))
    await expect(
      packLobule({ page: folder, version: PACKAGE.version, out: join(dir, 'out') }),
    ).rejects.toThrow("the archive's page links files it lacks: index.html: extra.js")
  })
})
