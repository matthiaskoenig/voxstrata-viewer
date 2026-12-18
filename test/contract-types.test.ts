// The viewer's types of what it reads of a store against the types of the pinned
// @voxstrata/contract, generated from the simulator's schemas: mutually assignable on the fields
// the viewer reads, so that a field the contract changes fails the type check here before a reader
// misreads it. The contract is the truth: where they disagree, the reader's type changes. Checked
// by vitest's type check (vite.config.ts) and by `npm run typecheck`.
import type { RunInfo as ContractRunInfo, result5, VoxelResultMeta } from '@voxstrata/contract'
import { expectTypeOf, test } from 'vitest'
import type { RunInfo } from '../src/source/types'
import type { Provenance, TagKind, VoxelMeta } from '../voxel/store/meta'

test('the_run_record_type_agrees_with_the_contract', () => {
  // The fields of the record of a result/4 run (`run/`) the viewer reads and shows by their parts
  // (src/source/zarr-info.ts, src/ui/run-info.ts). The study and the scene it keeps as JSON objects
  // (study/1 and scene/1 of the contract), which it shows whole and of which it checks each part it
  // reads as it reads it.
  type Read =
    | 'study_file'
    | 'voxstrata'
    | 'sbmlsim_core'
    | 'petsc_options'
    | 'solver'
    | 'processes'
    | 'threads'
    | 'partition'
    | 'phases'
    | 'started'
    | 'finished'
  expectTypeOf<Pick<RunInfo, Read>>().toExtend<Pick<ContractRunInfo, Read>>()
  expectTypeOf<Pick<ContractRunInfo, Read>>().toExtend<Pick<RunInfo, Read>>()
})

test('the_voxel_meta_type_agrees_with_the_contract', () => {
  // The root's attributes `voxstrata` of a result/5 store (`VoxelResultMeta`) as the reader keeps
  // them in `VoxelMeta` (voxel/store/meta.ts `rootMeta`): in camel case, an absent value defaulted,
  // and the record of the run (`voxstrata.provenance`) by its sections as written.
  type Grid = VoxelResultMeta['grid']
  type Written = NonNullable<VoxelResultMeta['provenance']>
  interface Viewer {
    grid: VoxelMeta['grid']
    times: VoxelMeta['times']
    mriLevel: VoxelMeta['mriLevel']
    tagKind: TagKind
    sections: keyof Provenance
    simulation: Provenance['simulation']
    engine: Provenance['engine']
    voxels: Provenance['voxels']
    composition: Provenance['composition']
    settings: Provenance['settings']
    run: Provenance['run']
    runtimes: Provenance['runtimes']
    infrastructure: Provenance['infrastructure']
  }
  interface Contract {
    grid: { minUm: Grid['min_um']; voxelUm: Grid['voxel_um']; dims: Grid['dims'] }
    times: VoxelResultMeta['times']
    mriLevel: Exclude<VoxelResultMeta['mri_level'], undefined>
    tagKind: result5.TagKind
    sections: keyof Written
    simulation: Written['simulation']
    engine: Written['engine']
    voxels: Written['voxels']
    composition: Written['composition']
    settings: Written['settings']
    run: Written['run']
    runtimes: Written['runtimes']
    infrastructure: Written['infrastructure']
  }
  expectTypeOf<Viewer>().toExtend<Contract>()
  expectTypeOf<Contract>().toExtend<Viewer>()
  // The contract's tags are at most 16 (a bit each of the image tags/), which the reader checks as
  // it reads them (MAX_TAGS) into lists: the contract's tags are its lists.
  type Tags = NonNullable<VoxelMeta['tags']>
  expectTypeOf<NonNullable<VoxelResultMeta['tags']>>().toExtend<Tags['names']>()
  expectTypeOf<NonNullable<VoxelResultMeta['tag_kinds']>>().toExtend<Tags['kinds']>()
})
