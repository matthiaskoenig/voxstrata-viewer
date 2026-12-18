// The types of scripts/release/pack.mjs, for the tests (test/release.test.ts).

/** The folder the archive unpacks into. */
export const FOLDER: string

/** What the page folder must hold, relative to it. */
export const PAGE_FILES: readonly string[]

/** The archive of `version`: voxstrata-lobule-v<version>.tar.gz. */
export function archiveName(version: string): string

/**
 * Packs the page folder `page` (a bundle of the lobule demo) as the asset of the release
 * `version` into `out`: the paths of the archive and of its .sha256.
 */
export function packLobule(options: {
  page: string
  version: string
  out: string
}): Promise<{ archive: string; sha256: string }>
