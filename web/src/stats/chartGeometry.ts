/** The column under `x` in a plot of `count` even columns; past an edge — the edge column. */
export function columnAt(x: number, left: number, width: number, count: number): number {
  if (width <= 0 || count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.floor(((x - left) / width) * count)))
}

/** How far a tip standing from `left` to `right` moves to keep `margin` to both edges of the window; one wider than it keeps its start. */
export function tipShift(left: number, right: number, viewport: number, margin: number): number {
  const over = Math.max(0, right - (viewport - margin))
  return Math.max(margin - left, 0 - over)
}
