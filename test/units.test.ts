// The units the viewer shows the quantities of a store in (the user's decision): the store's
// reference units converted for display only, by the unit of each array.
import { describe, expect, test } from 'vitest'
import { shownUnit } from '../src/source/units'

describe('the units shown', () => {
  test('a_pressure_is_shown_in_mmHg', () => {
    expect(shownUnit('Pa', 'pressures')).toEqual({ unit: 'mmHg', scale: 1 / 133.322387415 })
  })

  test('a_flow_is_shown_in_mL_per_min', () => {
    expect(shownUnit('um^3/s', 'flows')).toEqual({ unit: 'mL/min', scale: 6e-11 })
  })

  test('a_volume_is_shown_in_mL', () => {
    expect(shownUnit('um^3', 'volumes')).toEqual({ unit: 'mL', scale: 1e-12 })
  })

  test('a_conductance_is_shown_in_mL_per_min_and_mmHg', () => {
    expect(shownUnit('um^3/(s*Pa)', 'conductances')).toEqual({
      unit: 'mL/(min*mmHg)',
      scale: 6e-11 * 133.322387415,
    })
  })

  test('a_length_is_shown_in_mm_but_a_radius_in_um', () => {
    expect(shownUnit('um', 'length')).toEqual({ unit: 'mm', scale: 1e-3 })
    expect(shownUnit('um', 'radius_scaled')).toEqual({ unit: 'um', scale: 1 })
    expect(shownUnit('um', 'radius')).toEqual({ unit: 'um', scale: 1 })
  })

  test('a_number_without_a_unit_is_shown_without_one', () => {
    expect(shownUnit('1', 'ODE_groups')).toEqual({ unit: '', scale: 1 })
  })

  test('any_other_unit_is_shown_as_stored', () => {
    expect(shownUnit('mM', 'c')).toEqual({ unit: 'mM', scale: 1 })
  })
})
