// The switches of Claude Code's rules files (BTN-2182), keyed by the file. No node imports: the page reads it.

/** What the user sets per rules file; a file without masks of its own has only `on`. */
export interface RuleFileSwitches {
  /** Off — the CLI does not load the file in the sessions Even Keel starts. */
  on: boolean
  /** An edit of a file under the rule's masks waits until the session has had the rule. */
  strict: boolean
  /** The merge of a branch that changed such files waits for shots, as a standard's does. */
  shots: boolean
  /** Masks of files `strict` and `shots` pass over. */
  except: string[]
}

/** A rules file as the lists show it. */
export interface RuleFile {
  /** The path inside `rules/`, `/`-separated. */
  file: string
  /** The masks of its `paths`; empty — loaded with every session. */
  paths: string[]
}

/** Where a rules file lies: `user` — `~/.claude/rules`, `project` — `.claude/rules` of the project's repository. */
export type RulePlace = 'user' | 'project'

export interface RuleRef {
  place: RulePlace
  /** The path inside the place's `rules/`, `/`-separated. */
  file: string
}

/** A rules file without a row of its own: the CLI loads it, Even Keel holds nothing by it. */
export const DEFAULT_RULE_SWITCHES: Readonly<RuleFileSwitches> = { on: true, strict: false, shots: false, except: [] }

/** A level's switches by the file's key (`ruleKey`), each with only what the level sets. */
export type RuleFileMap = Record<string, Partial<RuleFileSwitches>>

export const ruleKey = ({ place, file }: RuleRef): string => `${place}:${file}`

/** `user:ts/style.md` → its place and path; `undefined` — no such key, or a path that leaves the folder. */
export function ruleOfKey(key: string): RuleRef | undefined {
  const found = /^(user|project):(.+\.md)$/.exec(key)
  if (found === null) return undefined
  const file = found[2]!
  if (file.includes('\\') || file.split('/').some((part) => part === '' || part === '.' || part === '..')) return undefined
  return { place: found[1] as RulePlace, file }
}

/** One level's switches of a file, only those it names; `undefined` — it names none, `null` — not such an object. */
export function ruleSwitchesOf(value: unknown): Partial<RuleFileSwitches> | undefined | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const found: Partial<RuleFileSwitches> = {}
  for (const [field, given] of Object.entries(value)) {
    if (field === 'except') {
      if (!Array.isArray(given) || given.some((mask) => typeof mask !== 'string')) return null
      found.except = [...new Set(given.map((mask: string) => mask.trim().replace(/\\/g, '/')).filter((mask) => mask !== ''))]
    } else if (field === 'on' || field === 'strict' || field === 'shots') {
      if (typeof given !== 'boolean') return null
      found[field] = given
    } else return null
  }
  return Object.keys(found).length === 0 ? undefined : found
}

/** A narrower level's switches over a wider one's, field by field: a project keeps only what it changes in a shared rule. */
export function mergeRuleSwitches(wider: RuleFileMap, narrower: RuleFileMap): RuleFileMap {
  return Object.fromEntries([...new Set([...Object.keys(wider), ...Object.keys(narrower)])].map((key) => [key, { ...wider[key], ...narrower[key] }]))
}

/** A change of one level's switches of a file: the fields named, `null` takes the level's own value back. */
export type RuleFilePatch = { [Field in keyof RuleFileSwitches]?: RuleFileSwitches[Field] | null }

/**
 * One level's own switches of a file after a change; `undefined` — nothing of its own is left. A level that inherits
 * nothing (Even Keel's, a project's for a rule of its own) keeps no field equal to the default; a project's answer
 * about a shared rule stays even when it is the default, as it stands over Even Keel's.
 */
export function rulePatched(own: Partial<RuleFileSwitches> | undefined, patch: RuleFilePatch, { place }: RuleRef, project: string | null): Partial<RuleFileSwitches> | undefined {
  const inherits = project !== null && place === 'user'
  const same = (field: string, value: unknown) => JSON.stringify(value) === JSON.stringify(DEFAULT_RULE_SWITCHES[field as keyof RuleFileSwitches])
  const named = ruleSwitchesOf(Object.fromEntries(Object.entries({ ...own, ...patch }).filter(([, value]) => value !== null && value !== undefined))) ?? {}
  return ruleSwitchesOf(Object.fromEntries(Object.entries(named).filter(([field, value]) => inherits || !same(field, value)))) ?? undefined
}

/** A rules file as the `agent-bridge` hook takes it (`hooks/rule-gate.mjs`). */
export interface HeldRule extends RuleRef, Pick<RuleFileSwitches, 'strict' | 'shots' | 'except'> {
  /** Turned off: the hook gives its text to no session. */
  on?: false
}

/**
 * Every rule with switches of its own. A Claude Code session is held only to the strict ones and those with shots; to an
 * agent that loads no rules the hook brings every rule on the disk, so it must know of one turned off.
 */
export function ruleRows(switches: RuleFileMap): HeldRule[] {
  return Object.entries(switches).flatMap(([key, own]) => {
    const { on, strict, shots, except } = { ...DEFAULT_RULE_SWITCHES, ...own }
    const rule = ruleOfKey(key)
    if (rule === undefined) return []
    return [on ? { ...rule, strict, shots, except } : { ...rule, on, strict: false, shots: false, except }]
  })
}

/** The rules files a session of an agent other than Claude Code starts with (`SessionStart.ruleFiles`, BTN-2185). */
export interface StartRuleFiles {
  /** The machine's folder of the user's rules. */
  user: string
  /** The project's switches over the shared ones. */
  switches: RuleFileMap
}
