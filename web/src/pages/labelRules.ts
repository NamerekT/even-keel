import type { ChainRules } from '../../../src/chain/rules.js'

export type LabelRule = 'excluded' | 'required'
type Rules = Pick<ChainRules, 'requiredLabels' | 'excludedLabels'>

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

/** What the project's chain rules say of a label; `null` — they do not name it. */
export function labelRule(rules: Rules, name: string): LabelRule | null {
  if (rules.excludedLabels.some((each) => same(each, name))) return 'excluded'
  return rules.requiredLabels.some((each) => same(each, name)) ? 'required' : null
}

/**
 * What a merge changes for the chain (BTN-2279): the rule of the label that goes away moves to the one that stays, and
 * without one the merged tasks come under the rule the other has. `null` — nothing changes.
 */
export function mergeEffect(rules: Rules, from: string, to: string): { kind: 'moves' | 'meets'; rule: LabelRule } | null {
  const was = labelRule(rules, from)
  const target = labelRule(rules, to)
  if (was === target) return null
  if (was !== null) return { kind: 'moves', rule: was }
  return target === null ? null : { kind: 'meets', rule: target }
}
