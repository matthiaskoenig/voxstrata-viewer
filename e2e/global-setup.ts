// Once for all end-to-end tests and workers: two stores of `voxstrata run`, the golden stores of the
// pinned @voxstrata/contract (test/golden.ts), copied side by side into a temporary directory: the
// default lobule with the SPT model (`fem-2d-lobule`, 3 outputs over 10 min) and the tiny 3D lobule
// (`fem-3d-lobule`, 3 outputs over 30 min). Their directories (holding `result.zarr`) go to the
// tests in `LOBULE_RUN_ENV` and `LOBULE3D_RUN_ENV`, which `runOf` reads.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyGolden } from '../test/golden'

/** The environment variable which names the run's directory. */
export const LOBULE_RUN_ENV = 'VOXSTRATA_VIEWER_LOBULE_RUN'

/** The output times of the run, s. */
export const LOBULE_TIMES = [0, 300, 600]

/** The environment variable which names the 3D run's directory. */
export const LOBULE3D_RUN_ENV = 'VOXSTRATA_VIEWER_LOBULE3D_RUN'

/** The output times of the 3D run, s. */
export const LOBULE3D_TIMES = [0, 900, 1800]

/** The directory of the run the global setup names in `env`, which holds its `result.zarr`. */
export function runOf(env: typeof LOBULE_RUN_ENV | typeof LOBULE3D_RUN_ENV): string {
  const dir = process.env[env]
  if (dir === undefined || dir === '') {
    throw new Error(`${env} is not set: the global setup (e2e/global-setup.ts) has not run`)
  }
  return dir
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const dir = await mkdtemp(join(tmpdir(), 'voxstrata-viewer-lobule-'))
  try {
    process.env[LOBULE_RUN_ENV] = await copyGolden('fem-2d-lobule', dir)
    process.env[LOBULE3D_RUN_ENV] = await copyGolden('fem-3d-lobule', dir)
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  return () => rm(dir, { recursive: true, force: true })
}
