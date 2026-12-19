// The units the viewer shows a store's quantities in (the user's decision): the store and its
// reader keep the reference units, and the colour bar and the quantity list convert for display
// only, by the unit of the array (its attribute `units`). A unit the table lacks is shown as stored.

/** A unit shown and the factor from the stored value to the value shown. */
export interface Shown {
  unit: string
  scale: number
}

/** One mmHg in Pa. */
const MMHG = 133.322387415

/** One um^3/s in mL/min: 1 um^3 is 1e-12 mL, a minute 60 s. */
const ML_PER_MIN = 6e-11

/** The units shown by the stored unit. */
const SHOWN: Readonly<Record<string, Readonly<Shown>>> = {
  Pa: { unit: 'mmHg', scale: 1 / MMHG },
  'um^3/s': { unit: 'mL/min', scale: ML_PER_MIN },
  'um^3': { unit: 'mL', scale: 1e-12 },
  'um^3/(s*Pa)': { unit: 'mL/(min*mmHg)', scale: ML_PER_MIN * MMHG },
  um: { unit: 'mm', scale: 1e-3 },
  '1': { unit: '', scale: 1 },
}

/**
 * The unit the quantity `name` of the stored unit `stored` is shown in, and the factor to it: a
 * length in mm, but a radius (a name starting with `radius`) in um as stored.
 */
export function shownUnit(stored: string, name: string): Shown {
  if (stored === 'um' && name.startsWith('radius')) return { unit: 'um', scale: 1 }
  const shown = SHOWN[stored]
  return shown ? { ...shown } : { unit: stored, scale: 1 }
}
