import { DEFAULT_RULE_SWITCHES, ruleKey, type RuleFile, type RuleFileMap, type RulePlace, type RuleFileSwitches, type RuleRef } from '../../../src/projects/ruleFiles.js'

export type RuleField = keyof RuleFileSwitches
export type RuleValue = RuleFileSwitches[RuleField]
/** What a level holds of a field; `null` — a project leaves it to the general settings. */
export type HeldValue = RuleValue | null

export const RULE_FIELDS = Object.keys(DEFAULT_RULE_SWITCHES) as RuleField[]

/** The switches of the general settings and the project's own; `own: null` — the general settings themselves. */
export interface RuleLevels {
  shared: RuleFileMap
  own: RuleFileMap | null
}

/** Only a shared rule seen from a project has a value above it to go back to. */
export const inherits = (rule: RuleRef, { own }: RuleLevels): boolean => own !== null && rule.place === 'user'

/** What the rule's fields are where this level sets nothing. */
export const baseOf = (rule: RuleRef, levels: RuleLevels): RuleFileSwitches => ({ ...DEFAULT_RULE_SWITCHES, ...(inherits(rule, levels) ? levels.shared[ruleKey(rule)] : {}) })

export function heldOf(rule: RuleRef, field: RuleField, levels: RuleLevels): HeldValue {
  const set = (levels.own ?? levels.shared)[ruleKey(rule)]?.[field]
  return set ?? (inherits(rule, levels) ? null : DEFAULT_RULE_SWITCHES[field])
}

/** The key one field of one rule is held and sent by (`useOptimistic`). */
export const fieldKey = (rule: RuleRef, field: RuleField) => `${ruleKey(rule)}|${field}`

export const heldValues = (rules: readonly RuleRef[], levels: RuleLevels): Record<string, HeldValue> =>
  Object.fromEntries(rules.flatMap((rule) => RULE_FIELDS.map((field) => [fieldKey(rule, field), heldOf(rule, field, levels)])))

export const sameHeld = (a: HeldValue, b: HeldValue) => JSON.stringify(a) === JSON.stringify(b)

/** What an edit sets: a shared rule set in a project to the general value inherits again, as the panel's other fields do. */
export const choiceOf = (rule: RuleRef, field: RuleField, value: RuleValue, levels: RuleLevels): HeldValue =>
  inherits(rule, levels) && sameHeld(value, baseOf(rule, levels)[field]) ? null : value

const rulesBy = (on: boolean) => (place: RulePlace, files: readonly RuleFile[], switches: RuleFileMap | undefined): string[] =>
  files.filter(({ file }) => (switches?.[ruleKey({ place, file })]?.on !== false) === on).map(({ file }) => file)

/** The rules files of a place a session gets, by the switches in force in its project. */
export const rulesOn = rulesBy(true)

/** Its rules files turned off there. */
export const rulesOff = rulesBy(false)
