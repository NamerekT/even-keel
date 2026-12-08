import { isLeakNorm, LEAK_NORM_KEYS, type LeakNormKey } from '../../../src/stats/leaks.js'
import { tokensOf } from '../ui/tokens.js'

/** A line of the Norms window: the project's own value or the shared one, as typed. */
export interface NormLine {
  own: boolean
  text: string
}

export const isTokenNorm = (key: LeakNormKey): boolean =>
  key === 'startTokens' || key === 'rampTokens' || key === 'hookTokens' || key === 'heavyTokens'

/** A typed norm as a number: tokens take `40k`, the rest a decimal comma too; `undefined` — not a number. */
export function normOf(key: LeakNormKey, text: string): number | undefined {
  if (isTokenNorm(key)) return tokensOf(text)
  const trimmed = text.trim().replace(',', '.')
  return /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : undefined
}

/**
 * What a save sends: a norm made own or changed — its number, a norm put back to the shared one — `null`; `undefined`
 * — an own norm is not valid.
 */
export function normChanges(lines: Record<LeakNormKey, NormLine>, own: Partial<Record<LeakNormKey, number>>): Partial<Record<LeakNormKey, number | null>> | undefined {
  const values: Partial<Record<LeakNormKey, number | null>> = {}
  for (const key of LEAK_NORM_KEYS) {
    const line = lines[key]
    if (!line.own) {
      if (own[key] !== undefined) values[key] = null
      continue
    }
    const value = normOf(key, line.text)
    if (value === undefined || !isLeakNorm(key, value)) return undefined
    if (value !== own[key]) values[key] = value
  }
  return values
}
