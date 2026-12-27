/** Where the start screen's sea puts its picture, its line and its buttons, in px of the box it fills. */
export interface SeaLayout {
  /** The picture's font size. */
  size: number
  /** The calm water's level. */
  line: number
  /** Rows of the picture, past the bottom of the box. */
  rows: number
  /** The picture's top, the line's place's top and the buttons' top. */
  top: number
  taleTop: number
  firstTop: number
}

/** A row of the picture in font sizes: the `line-height` of `sea.css`. */
export const SEA_LEADING = 1.1
/** Rows of the picture from its top to the calm water, `SEA_ROW` and the half the mark stands at. */
const ABOVE_WATER = 22.5
/** Rows over the water the line stands above, and under it the buttons stand below. */
const TALE_ROWS = 18
const UNDER_ROWS = 6
/** The share of the height the water keeps to while nothing needs it elsewhere. */
const WATER_AT = 0.64
const SIZE = { min: 8, max: 24, perWidth: 72 }
/** The space the line's place keeps round it: 24px above and 16px below. */
const TALE_AIR = 40
const FOOT_AIR = 40

/**
 * `tale` — the height the longest story takes; `foot` — the buttons', 0 with none. The boat takes what the two leave, the
 * water goes down or up only where they do not fit otherwise.
 */
export function seaLayout({ width, height, tale, foot }: { width: number; height: number; tale: number; foot: number }): SeaLayout {
  const talk = tale + TALE_AIR
  const below = foot === 0 ? 0 : foot + FOOT_AIR
  const size = Math.max(SIZE.min, Math.min(width / SIZE.perWidth, (height - talk - below) / ((TALE_ROWS + UNDER_ROWS + 1) * SEA_LEADING), SIZE.max))
  const row = size * SEA_LEADING
  const line = Math.min(Math.max(talk + TALE_ROWS * row, height * WATER_AT), height - UNDER_ROWS * row - below)
  // Never shorter than the picture itself: the sea and the sky stand 22 rows over the water.
  const rows = 22 + Math.max(UNDER_ROWS, Math.ceil((height - line) / row) + 1)
  return {
    size,
    line,
    rows,
    top: line - ABOVE_WATER * row,
    taleTop: Math.round(line - TALE_ROWS * row - talk + 24),
    firstTop: line + UNDER_ROWS * row,
  }
}

/** Columns that cover `width` with a little to spare, an odd number of them: the middle one is the mast's. */
export function seaColumns(width: number, char: number): number {
  const columns = Math.ceil(width / char) + 2
  return columns % 2 === 0 ? columns + 1 : columns
}
