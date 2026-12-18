// A geometry/1 store in the app (Chromium with WebGPU on SwiftShader): the golden
// `geometry-cube-quad` (four vessel trees, their terminals and the hull of the cube they fill)
// opens in the geometry view, without a time bar: its trees coloured by tree or by a quantity of
// their edges, which the colour bar shows in the units of the viewer (flows in mL/min, pressures
// in mmHg); the colour, the trees shown and the rest of the view in the address. The golden
// `geometry-slide-field` holds no vessel graphs, which the view says; a result store opened
// afterwards forgets the geometry's colour.
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { serve, type Served } from '../scripts/serve'
import { goldenDir } from '../test/golden'

let server: Served
let cube: string
let field: string
let fem: string

test.beforeAll(async () => {
  // the golden stores side by side, read only
  server = await serve(join(goldenDir('geometry-cube-quad'), '..'))
  cube = `${server.url}geometry-cube-quad/`
  field = `${server.url}geometry-slide-field/`
  fem = `${server.url}fem-2d-lobule/result.zarr`
})

test.afterAll(async () => {
  await server.close()
})

let errors: string[] = []
test.beforeEach(({ page }) => {
  errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
})
test.afterEach(() => {
  expect(errors).toEqual([])
})

/** The parameter `name` of the page's address. */
const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name)

/** Opens the app on the store at `url` with `query`, and waits for the view `drawn`. */
async function open(page: Page, url: string, query = '', drawn = 'geometry:tree'): Promise<void> {
  await page.goto(`/?result=${encodeURIComponent(url)}${query}`)
  const viewer = page.locator('.viewer')
  await expect(viewer).toHaveAttribute('data-state', 'ready')
  await expect(viewer).toHaveAttribute('data-drawn', drawn, { timeout: 20_000 })
  await expect(viewer).toHaveAttribute('data-busy', 'false')
}

test('a_geometry_store_opens_in_the_geometry_view', async ({ page }) => {
  await open(page, cube)
  await expect(page.locator('.geometry-view canvas')).toBeVisible()
  // a geometry has no times
  await expect(page.locator('.time-bar')).toHaveCount(0)
  await expect(page.locator('.geometry-view h1')).toHaveText('geometry-cube-quad')
  // the trees, each with its check box
  for (const tree of ['A', 'B', 'P', 'V']) {
    await expect(page.locator(`input[name="tree-${tree}"]`)).toBeChecked()
  }
})

test('the_colour_list_holds_the_quantities_in_the_viewers_units', async ({ page }) => {
  await open(page, cube)
  const colour = page.locator('select[name="colour"]')
  await expect(colour.locator('option[value="flows"]')).toHaveText('flows (mL/min)')
  await colour.selectOption('flows')
  await expect(page.locator('.viewer')).toHaveAttribute('data-drawn', 'geometry:flows')
  const legend = page.locator('[data-legend="edges"]')
  await expect(legend.locator('.heading')).toHaveText('flows (mL/min)')
  await expect.poll(() => param(page, 'colour')).toBe('flows')
  await colour.selectOption('pressures')
  await expect(page.locator('.viewer')).toHaveAttribute('data-drawn', 'geometry:pressures')
  await expect(legend.locator('.heading')).toHaveText('pressures (mmHg)')
  await expect.poll(() => param(page, 'colour')).toBe('pressures')
  // the address opens the view again as it was left
  await page.reload()
  await expect(page.locator('.viewer')).toHaveAttribute('data-drawn', 'geometry:pressures', {
    timeout: 20_000,
  })
  await expect(colour).toHaveValue('pressures')
})

test('the_terminals_by_tree_off_or_by_a_quantity_with_its_own_legend', async ({ page }) => {
  await open(page, cube)
  const terminals = page.locator('select[name="terminals"]')
  await expect(terminals).toHaveValue('1')
  await expect(page.locator('[data-legend="terminals"]')).toHaveCount(0)
  await terminals.selectOption('pressure')
  await expect(page.locator('[data-legend="terminals"] .heading')).toHaveText(
    'terminal pressure (mmHg)',
  )
  await expect.poll(() => param(page, 'terminals')).toBe('pressure')
  await terminals.selectOption('0')
  await expect(page.locator('[data-legend="terminals"]')).toHaveCount(0)
  await expect.poll(() => param(page, 'terminals')).toBe('0')
  await page.locator('input[name="hull"]').uncheck()
  await expect.poll(() => param(page, 'hull')).toBe('0')
})

test('hiding_a_tree_updates_the_trees_of_the_address', async ({ page }) => {
  await open(page, cube)
  await page.locator('input[name="tree-P"]').uncheck()
  await expect.poll(() => param(page, 'trees')).toBe('A,B,V')
  await page.locator('input[name="tree-P"]').check()
  await expect.poll(() => param(page, 'trees')).toBeNull()
})

test('a_bad_colour_is_shown_by_tree_and_said', async ({ page }) => {
  await open(page, cube, '&colour=speed')
  await expect(page.locator('.stage-notices')).toContainText(
    'The geometry has no quantity speed: it is coloured by tree.',
  )
  await expect.poll(() => param(page, 'colour')).toBe('tree')
})

test('a_store_without_vessel_graphs_says_so', async ({ page }) => {
  await open(page, field, '', 'geometry:none')
  await expect(page.locator('.geometry-view .stage-note')).toHaveText(
    /this store holds no vessel graphs; its polygons and rasters are not shown/i,
  )
})

test('a_result_store_opened_afterwards_forgets_the_colour', async ({ page }) => {
  await open(page, cube, '&colour=flows', 'geometry:flows')
  expect(param(page, 'colour')).toBe('flows')
  await page.evaluate((url) => {
    document.querySelector('voxstrata-viewer')?.setAttribute('result', url)
  }, fem)
  await expect(page.locator('.viewer')).toHaveAttribute('data-drawn', /^field:/, {
    timeout: 20_000,
  })
  await expect(page.locator('.geometry-view')).toHaveCount(0)
  expect(param(page, 'colour')).toBeNull()
})
