// The arrays of a Zarr v3 store, read with zarrita: one opened with its type and shape checked, or
// read whole. Every source of a store reads through them (zarr.ts, geometry.ts), its refusals
// worded by `fail`, which names the store and its format.
import * as zarr from 'zarrita'

export type Store = zarr.AsyncReadable
export type Root = zarr.Location<Store>
export type Dtype = 'float64' | 'uint8' | 'uint16' | 'uint32' | 'uint64'

/** The error of a store for `message`: names the store and its format. */
export type Fail = (message: string) => Error

/** The array `path` of type `dtype`, its shape checked against `shape` (`null`: any size). */
export async function open<D extends Dtype>(
  root: Root,
  fail: Fail,
  path: string,
  dtype: D,
  shape: (number | null)[],
  chunks?: number[],
): Promise<zarr.Array<D, Store>> {
  let array: zarr.Array<zarr.DataType, Store>
  try {
    array = await zarr.open.v3(root.resolve(path), { kind: 'array' })
  } catch (error) {
    throw fail(`cannot open ${path}: ${String(error)}`)
  }
  const fits =
    array.shape.length === shape.length && shape.every((n, i) => n === null || n === array.shape[i])
  if (!array.is(dtype) || !fits) {
    const expected = shape.map((n) => (n === null ? '_' : String(n))).join(', ')
    throw fail(`${path} is ${array.dtype} [${array.shape.join(', ')}], not ${dtype} [${expected}]`)
  }
  if (chunks?.some((n, i) => n !== array.chunks[i])) {
    throw fail(
      `${path} has chunks [${array.chunks.join(', ')}], not [${chunks.join(', ')}]: ` +
        'it was written by another version of voxstrata, rerun it',
    )
  }
  // `is` narrows to zarrita's `NarrowDataType<DataType, D>`, which is `D` itself for these types
  return array as zarr.Array<D, Store>
}

const EMPTY = {
  float64: () => new Float64Array(0),
  uint8: () => new Uint8Array(0),
  uint16: () => new Uint16Array(0),
  uint32: () => new Uint32Array(0),
  uint64: () => new BigUint64Array(0),
}

/** The whole array `path`, flattened row-major. */
export async function whole<D extends Dtype>(
  root: Root,
  fail: Fail,
  path: string,
  dtype: D,
  shape: (number | null)[],
): Promise<zarr.TypedArray<D>> {
  const array = await open(root, fail, path, dtype, shape)
  // zarrita cannot read an array of no elements (`cells/element` of a study without cells)
  if (array.shape.includes(0)) return EMPTY[dtype]() as zarr.TypedArray<D>
  return (await zarr.get(array)).data
}
