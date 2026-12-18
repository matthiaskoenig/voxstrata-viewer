// The stores of the timing gates which no release carries: runs of voxstrata too large for the
// showcase's archive (showcase.lock.json, which scripts/showcase.mjs fetches), made where the gates
// run. Each is named by an environment variable, its result.zarr, and looked for nowhere else: a
// gate without its store is skipped, saying how to make it; a variable which names no store fails
// the gate.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from '@playwright/test'

/** A store of a gate: the variable which names it, its path ('' unset) and how it is made. */
export interface PerfStore {
  env: string
  path: string
  how: string
}

/** The store the environment variable `env` names, made as `how` says. */
export function perfStore(env: string, how: string): PerfStore {
  return { env, path: process.env[env] ?? '', how }
}

/**
 * The path of `store` for the test that runs: the test is skipped where its variable is not set,
 * and fails where it names no store.
 */
export function useStore(store: PerfStore): string {
  test.skip(store.path === '', `no store: ${store.env} names none (${store.how})`)
  if (!existsSync(join(store.path, 'zarr.json'))) {
    throw new Error(`${store.env}: no store at ${store.path} (no zarr.json)`)
  }
  return store.path
}
