const CELLS = 3

/** How full each cell of `LimitCells` is, in percent: one cell a started 5-hour window, three at most. */
export function limitFill(share: number): number[] {
  const count = Math.min(Math.max(Math.ceil(share / 100), 1), CELLS)
  return Array.from({ length: count }, (_, index) => Math.min(Math.max(share - index * 100, 0), 100))
}
