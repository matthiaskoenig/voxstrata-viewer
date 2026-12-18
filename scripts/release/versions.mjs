#!/usr/bin/env node
// The one version of the viewer: "version" of package.json, which package-lock.json holds twice
// (its "version" and packages[""].version). A release is the tag v<version>, a prerelease
// vX.Y.Z-rc.N (docs/development.md, Releases).
//
// Usage: node scripts/release/versions.mjs <command> [<arg>] [--root <dir>]
//
//   valid <version>   exit 0 if <version> is X.Y.Z or X.Y.Z-rc.N (no leading zeros), else 1
//   version           print the version of package.json
//   check <tag>       exit 0 if <tag> is v plus the version of package.json and of both places
//                     of the lock, else 1, naming each which disagrees
//
// --root names the repository (default: the one this script is in). Usage errors exit 2.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** X.Y.Z or X.Y.Z-rc.N, each number without leading zeros (semver's). */
export const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-rc\.(0|[1-9]\d*))?$/

const USAGE = 'usage: node scripts/release/versions.mjs valid <version> | version | check <tag>'

/** @param {string} version */
export function isVersion(version) {
  return VERSION.test(version)
}

/**
 * The versions of the repository at `root`: package.json's, and the lock's two.
 * @param {string} root
 */
export function versionsOf(root) {
  const read = (/** @type {string} */ file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const manifest = read('package.json')
  const lock = read('package-lock.json')
  return {
    'package.json': manifest.version,
    'package-lock.json': lock.version,
    'package-lock.json packages[""]': lock.packages?.['']?.version,
  }
}

/**
 * Each place whose version is not `tag` without its v, with what it holds; none if all agree.
 * @param {string} root
 * @param {string} tag
 */
export function disagreements(root, tag) {
  const version = tag.startsWith('v') ? tag.slice(1) : undefined
  if (version === undefined || !isVersion(version)) {
    return [`${tag} is not a tag v<version> (X.Y.Z or X.Y.Z-rc.N)`]
  }
  return Object.entries(versionsOf(root))
    .filter(([, held]) => held !== version)
    .map(([place, held]) => `${place} holds ${String(held)}, not ${version}`)
}

function main(argv) {
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const args = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
      const value = argv[++i]
      if (value === undefined) return usage()
      root = resolve(value)
    } else {
      args.push(argv[i])
    }
  }
  const [command, arg, ...rest] = args
  if (rest.length > 0) return usage()
  switch (command) {
    case 'valid':
      if (arg === undefined) return usage()
      if (isVersion(arg)) return 0
      console.error(`${arg} is not a version (X.Y.Z or X.Y.Z-rc.N)`)
      return 1
    case 'version':
      if (arg !== undefined) return usage()
      console.log(versionsOf(root)['package.json'])
      return 0
    case 'check': {
      if (arg === undefined) return usage()
      const wrong = disagreements(root, arg)
      for (const line of wrong) console.error(line)
      return wrong.length === 0 ? 0 : 1
    }
    default:
      return usage()
  }
}

function usage() {
  console.error(USAGE)
  return 2
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
