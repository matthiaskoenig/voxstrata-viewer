// The overview of the site (docs/index.md) passes the address `voxstrata serve` prints,
// `<site>/?store=<url>#token=<t>`, on to the viewer's page, showcase/app/, with its query and its
// hash: its script, taken from the page, run against a stub of the location.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const PAGE = fileURLToPath(new URL('../docs/index.md', import.meta.url))

/** The script of the overview, its first `<script>` element. */
function script(): string {
  const match = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(PAGE, 'utf8'))
  if (!match?.[1]) throw new Error(`no <script> in ${PAGE}`)
  return match[1]
}

/** Runs the script at a location of `search` and `hash`; the addresses it was replaced by. */
function run(search: string, hash: string): string[] {
  const replace = vi.fn<(url: string) => void>()
  const location = { search, hash, replace }
  // the page's own script, as it is
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const page = new Function('location', script()) as (at: typeof location) => void
  page(location)
  return replace.mock.calls.map(([url]) => url)
}

describe('the overview passes a server on', () => {
  it('sends_store_and_token_to_the_viewer_page', () => {
    expect(run('?store=http://127.0.0.1:8787/', '#token=3f9c')).toEqual([
      'showcase/app/?store=http://127.0.0.1:8787/#token=3f9c',
    ])
  })

  it('keeps_the_other_parameters', () => {
    expect(run('?store=http://127.0.0.1:8787/&vars=S', '')).toEqual([
      'showcase/app/?store=http://127.0.0.1:8787/&vars=S',
    ])
  })

  it('stays_without_a_store', () => {
    expect(run('', '')).toEqual([])
    expect(run('?result=example/result.zarr', '#token=3f9c')).toEqual([])
  })
})
