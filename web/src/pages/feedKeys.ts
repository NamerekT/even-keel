/**
 * React keys of a session's last lines: the line's moment and its place among the lines of that moment. The feed is a
 * window that moves on with each new line, so a key by the place in it would build every line anew (EKR-255).
 */
export function feedKeys(lines: readonly { at: string }[]): string[] {
  const seen = new Map<string, number>()
  return lines.map(({ at }) => {
    const nth = seen.get(at) ?? 0
    seen.set(at, nth + 1)
    return `${at}-${nth}`
  })
}
