import { colorOf } from '../link/colors.js'

/** The palette's slots: `--series-1` … `--series-8` on the page. */
export const PROJECT_COLORS = 8

/** A project's colour: a slot of the palette, which follows the theme, or an own `#rrggbb`. */
export type ProjectColor = number | string

/** A colour as the `color` setting holds it, an own one in lower case; `undefined` — neither a slot nor `#rrggbb`. */
export function projectColorOf(value: unknown): ProjectColor | undefined {
  if (typeof value === 'string') return colorOf(value)
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= PROJECT_COLORS ? (value as number) : undefined
}

/** The slots no project has as its own, lowest first. */
export function freeSlots(taken: Iterable<ProjectColor | null>): number[] {
  const used = new Set(taken)
  return Array.from({ length: PROJECT_COLORS }, (_, index) => index + 1).filter((slot) => !used.has(slot))
}

/** The slot a project with an own colour goes back to: the one it was saved with, else a free one. */
export function paletteSlot(saved: ProjectColor | null, others: Iterable<ProjectColor | null>): number {
  return typeof saved === 'number' ? saved : (freeSlots(others)[0] ?? 1)
}

/**
 * The color of each project by its key, in the order of the config: its own, or the first slot no project has as its own
 * and no earlier project was given. A config without colors gets the colors of the positions, as before BTN-207; a
 * project past the free ones gets none.
 */
export function colorsOf(keys: string[], own: Record<string, ProjectColor>): Record<string, ProjectColor> {
  const free = freeSlots(Object.values(own))
  return Object.fromEntries(
    keys.flatMap((key) => {
      const color = own[key] ?? free.shift()
      return color === undefined ? [] : [[key, color]]
    }),
  )
}
