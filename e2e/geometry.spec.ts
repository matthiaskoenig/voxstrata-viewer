// A geometry/1 store in the app (Chromium with WebGPU on SwiftShader): the golden
// `geometry-cube-quad` (four vessel trees, their terminals and the hull of the cube they fill)
// opens in the geometry view, without a time bar: its trees coloured by tree or by a quantity of
// their edges, which the colour bar shows in the units of the viewer (flows in mL/min, pressures in
// mmHg, a node's the mean of each edge's two; in log where they span more than a hundredfold), its
// title whole on a row of its own above its controls; the colour, the trees shown and the rest of
// the view in the address; all trees hidden leave the hull alone, the legends saying nothing of
// theirs is drawn; values which could not be read are said in the legend and read again as the
// quantity is chosen anew. The terminals' design flows (`flow_scaled`) colour
// them with a bar in mL/min (the biliary tree's alone, without a value, say so); a terminal
// quantity the store lacks is by tree, said. The golden `geometry-slide-field` holds no vessel
// graphs, which the view says. Another geometry keeps the colour, the terminals, the hull and the
// segment budget where it holds them; a result store opened afterwards drops them, as a geometry
// opened after a result drops the result's parameters (`vars`, `time`, its `vstyle`).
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

const viewer = (page: Page) => page.locator('.viewer')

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
  await expect(legend.locator('.heading')).toHaveText(
    "pressures, mean of each edge's two nodes (mmHg)",
  )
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

/**
 * Opens the store at `url` in the page's viewer, as a host does, and waits for its new view (a
 * shell of `selector`) and `drawn`.
 */
async function switchTo(page: Page, url: string, selector: string, drawn: string | RegExp) {
  await page.evaluate((u) => {
    for (const old of document.querySelectorAll('voxstrata-viewer')) {
      old.shadowRoot?.querySelector('.shell')?.setAttribute('data-old', '1')
      old.setAttribute('result', u)
    }
  }, url)
  await expect(page.locator(`${selector}:not([data-old])`)).toBeVisible({ timeout: 20_000 })
  await expect(viewer(page)).toHaveAttribute('data-state', 'ready')
  await expect(viewer(page)).toHaveAttribute('data-drawn', drawn, { timeout: 20_000 })
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
}

test('the_flows_start_in_log_unless_the_user_chose', async ({ page }) => {
  await open(page, cube, '&colour=flows', 'geometry:flows')
  // the flows of the golden span more than a hundredfold, above 0
  await expect(viewer(page)).toHaveAttribute('data-drawn-scale', 'log')
  const legend = page.locator('[data-legend="edges"]')
  await expect(legend.locator('input[name="log"]')).toBeChecked()
  await legend.locator('input[name="log"]').uncheck()
  await expect(viewer(page)).toHaveAttribute('data-drawn-scale', 'linear')
  // the choice is the session's: kept as the view opens again in the page
  await switchTo(page, cube.replace(/\/$/, ''), '.geometry-view', 'geometry:flows')
  await expect(viewer(page)).toHaveAttribute('data-drawn-scale', 'linear')
})

test('the_titles_of_the_legends_are_whole_on_a_row_above_their_controls', async ({ page }) => {
  await open(page, cube, '&colour=pressures&terminals=flow_scaled', 'geometry:pressures')
  for (const [which, text] of [
    ['edges', "pressures, mean of each edge's two nodes (mmHg)"],
    ['terminals', 'terminal flow_scaled (mL/min)'],
  ] as const) {
    const legend = page.locator(`[data-legend="${which}"]`)
    const heading = legend.locator('.heading')
    await expect(heading).toHaveText(text)
    // nothing of it cut: it wraps where it is long
    const [scroll, client] = await heading.evaluate((h) => [h.scrollWidth, h.clientWidth])
    expect(scroll, `the title of the ${which}`).toBeLessThanOrEqual(client)
    // its controls on the row under it
    const title = await heading.boundingBox()
    for (const control of [
      legend.locator('label.log'),
      legend.locator('select[name="colormap"]'),
    ]) {
      const box = await control.boundingBox()
      expect(box?.y ?? NaN, `a control of the ${which}`).toBeGreaterThanOrEqual(
        (title?.y ?? NaN) + (title?.height ?? NaN),
      )
    }
  }
})

test('a_quantity_not_read_says_so_and_is_read_again_when_chosen_anew', async ({ page }) => {
  await open(page, cube)
  // the terminals' pressures fail to arrive, once
  let fail = true
  await page.route('**/points/trees.terminals/pressure/c/**', (route) =>
    fail ? route.fulfill({ status: 503, body: 'down' }) : route.fallback(),
  )
  const terminals = page.locator('select[name="terminals"]')
  await terminals.selectOption('pressure')
  const legend = page.locator('[data-legend="terminals"]')
  await expect(legend).toHaveText(/Its values could not be read \(.+\): the terminals are coloured/)
  await expect(legend).not.toHaveText(/Reading/)
  await expect(legend.locator('.bar')).toHaveCount(0)
  await expect(page.locator('.stage-errors')).toContainText('pressure:')
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
  // chosen anew: read again, drawn with its bar
  fail = false
  await terminals.selectOption('1')
  await terminals.selectOption('pressure')
  await expect(legend.locator('.bar')).toHaveCount(1)
  await expect(legend.locator('.note')).toContainText('Range of the trees')
  await expect(page.locator('.stage-errors')).toHaveCount(0)
  // the browser's own line of the failed request is no error of the page's
  errors = errors.filter((text) => !text.includes('status of 503'))
})

test('all_trees_hidden_leave_the_hull_alone_and_the_legends_say_so', async ({ page }) => {
  await open(page, cube, '&colour=flows&terminals=pressure', 'geometry:flows')
  await expect(page.locator('[data-legend="terminals"] .note')).toContainText('Range of the trees')
  for (const tree of ['A', 'B', 'P', 'V'])
    await page.locator(`input[name="tree-${tree}"]`).uncheck()
  await expect.poll(() => param(page, 'trees')).toBe('none')
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
  await expect(page.locator('[data-legend="edges"]')).toHaveText(/No vessels are shown\./)
  await expect(page.locator('[data-legend="terminals"]')).toHaveText(/No terminals are shown\./)
  await expect(page.locator('[data-legend="terminals"] .bar')).toHaveCount(0)
  await expect(page.locator('.stage-errors')).toHaveCount(0)
  // a tree shown again: its range
  await page.locator('input[name="tree-A"]').check()
  await expect(page.locator('[data-legend="terminals"] .note')).toContainText('Range of the trees')
})

test('the_terminals_design_flows_colour_them_with_a_bar_in_ml_per_min', async ({ page }) => {
  await open(page, cube)
  const terminals = page.locator('select[name="terminals"]')
  await expect(terminals.locator('option[value="flow_scaled"]')).toHaveText('flow_scaled (mL/min)')
  // the golden holds no terminal flow of all NaN any more
  await expect(terminals.locator('option[value="flow"]')).toHaveCount(0)
  await terminals.selectOption('flow_scaled')
  await expect.poll(() => param(page, 'terminals')).toBe('flow_scaled')
  const legend = page.locator('[data-legend="terminals"]')
  await expect(legend.locator('.heading')).toHaveText('terminal flow_scaled (mL/min)')
  await expect(legend.locator('.bar')).toHaveCount(1)
  await expect(legend.locator('.note')).toContainText('Range of the trees shown')
  await expect(legend.locator('.ticks')).toContainText('mL/min')
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
  // the biliary tree's terminals carry no design flow (NaN): alone, they say so, by tree
  for (const tree of ['A', 'P', 'V']) await page.locator(`input[name="tree-${tree}"]`).uncheck()
  await expect(legend).toHaveText(
    /None of the terminals shown has a value: they are coloured by tree\./,
  )
  await expect(legend.locator('.bar')).toHaveCount(0)
  await expect(page.locator('.stage-errors')).toHaveCount(0)
})

test('a_terminal_quantity_the_store_lacks_is_by_tree_and_said', async ({ page }) => {
  await open(page, cube, '&terminals=flow')
  await expect(page.locator('.stage-notices')).toContainText(
    'The terminals have no quantity flow: they are coloured by tree.',
  )
  await expect(page.locator('select[name="terminals"]')).toHaveValue('1')
  await expect(page.locator('[data-legend="terminals"]')).toHaveCount(0)
  await expect.poll(() => param(page, 'terminals')).toBe('1')
})

test('a_geometry_after_another_keeps_what_it_holds_and_drops_the_rest_with_a_note', async ({
  page,
}) => {
  await open(page, cube, '&colour=flows&terminals=pressure&hull=0&segments=50', 'geometry:flows')
  // the same store at another address: another opening
  await switchTo(page, cube.replace(/\/$/, ''), '.geometry-view', 'geometry:flows')
  await expect(page.locator('select[name="colour"]')).toHaveValue('flows')
  await expect(page.locator('select[name="terminals"]')).toHaveValue('pressure')
  await expect(page.locator('input[name="hull"]')).not.toBeChecked()
  // the budget below the store's 84 segments: lines, said slow as tubes
  await expect(page.locator('select[name="vessel-style"]')).toHaveValue('lines')
  expect(param(page, 'colour')).toBe('flows')
  expect(param(page, 'terminals')).toBe('pressure')
  expect(param(page, 'hull')).toBe('0')
  expect(param(page, 'segments')).toBe('50')
  // a geometry without the quantity: by tree, said
  await switchTo(page, field, '.geometry-view', 'geometry:none')
  await expect(page.locator('.stage-notices')).toContainText(
    'The geometry has no quantity flows: it is coloured by tree.',
  )
  await expect.poll(() => param(page, 'colour')).toBe('tree')
})

test('a_result_opened_after_a_geometry_drops_the_geometrys_parameters', async ({ page }) => {
  await open(
    page,
    cube,
    '&colour=flows&terminals=pressure&hull=0&segments=50&vstyle=lines',
    'geometry:flows',
  )
  for (const name of ['colour', 'terminals', 'hull', 'segments', 'vstyle']) {
    expect(param(page, name), name).not.toBeNull()
  }
  await switchTo(page, fem, '.shell:not(.geometry-view)', /^field:/)
  await expect(page.locator('.geometry-view')).toHaveCount(0)
  for (const name of ['colour', 'terminals', 'hull', 'segments', 'vstyle']) {
    await expect.poll(() => param(page, name), name).toBeNull()
  }
})

test('a_geometry_opened_after_a_result_drops_the_results_parameters', async ({ page }) => {
  await page.goto(`/?result=${encodeURIComponent(fem)}&vars=P&time=0&vstyle=tubes;off`)
  await expect(viewer(page)).toHaveAttribute('data-drawn', /^field:P@/, { timeout: 20_000 })
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
  for (const name of ['vars', 'time', 'vstyle']) {
    expect(param(page, name), name).not.toBeNull()
  }
  await switchTo(page, cube, '.geometry-view', 'geometry:tree')
  for (const name of ['vars', 'time', 'vstyle']) {
    await expect.poll(() => param(page, name), name).toBeNull()
  }
  // the result's vessel style is not the geometry's: its own start, nothing said
  await expect(page.locator('select[name="vessel-style"]')).toHaveValue('tubes')
  await expect(page.locator('.stage-notices')).not.toContainText('vessel style')
  // back to a result: it opens on its defaults, not on the first's
  await switchTo(page, fem, '.shell:not(.geometry-view)', /^field:/)
  expect(param(page, 'vars')).toBeNull()
})

test('a_vessel_style_given_with_a_geometry_is_the_geometrys', async ({ page }) => {
  await page.goto(`/?result=${encodeURIComponent(fem)}&vstyle=tubes;off`)
  await expect(viewer(page)).toHaveAttribute('data-drawn', /^field:/, { timeout: 20_000 })
  await page.evaluate((u) => {
    const element = document.querySelector('voxstrata-viewer')
    element?.setAttribute('vstyle', 'lines')
    element?.setAttribute('result', u)
  }, cube)
  await expect(page.locator('.geometry-view')).toBeVisible({ timeout: 20_000 })
  await expect(viewer(page)).toHaveAttribute('data-busy', 'false')
  await expect(page.locator('select[name="vessel-style"]')).toHaveValue('lines')
  await expect(page.locator('.stage-notices')).not.toContainText('vessel style')
})
