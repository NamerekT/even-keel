import type { CSSProperties } from 'react'
import type { ProjectColor } from '../../../src/projects/colors.js'

/** A slot of the palette, a project's own colour (`#rrggbb`), or `null` — none. */
export function seriesStyle(slot: ProjectColor | null): CSSProperties {
  return { '--series': slot === null ? 'var(--series-other)' : typeof slot === 'string' ? slot : `var(--series-${slot})` } as CSSProperties
}

/** Shades for a breakdown that is not by project; `--tone-1` is the biggest share. */
export const TONES = 6

export function toneStyle(slot: number | null): CSSProperties {
  return { '--series': slot === null ? 'var(--series-other)' : `var(--tone-${slot})` } as CSSProperties
}
