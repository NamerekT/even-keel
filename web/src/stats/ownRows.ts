import { isCarryName, isOwnName } from '../../../src/chain/fix.js'
import type { FixEpisode } from '../../../src/chain/launches.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { carryLabel } from '../state.js'

export type OwnSource = Pick<EvenKeelState, 'fixes' | 'config' | 'projectKeys' | 'projectLabels'>

/** A fix of a red main branch or a carry as a stats row shows it (BTN-1955): no tracker task, its facts instead. */
export interface OwnRow {
  title: string
  /** `null` — the episode is not in the state: an old bare name, or the state is not read yet. */
  status: string | null
  done: boolean
  facts: { label: string; value: string }[]
}

const SHORT = 7
const short = (commit: string | null) => commit?.slice(0, SHORT) ?? null

type Status = keyof typeof t.stats.tasks.own.status

function statusOf(episode: FixEpisode): Status {
  switch (episode.end?.how) {
    case undefined:
      return 'running'
    case 'landed':
      return 'fixed'
    case 'unneeded':
      return 'unneeded'
    case 'carried':
      return 'carried'
    case 'dropped':
    case 'lost':
      return 'dropped'
  }
}

/** The row of a fix or a carry by its episode id (`ABC-FIX.2`), the facts taken from the live state; `null` for a tracker task. */
export function ownRow(state: OwnSource | null, id: string): OwnRow | null {
  if (!isOwnName(id)) return null
  const { own } = t.stats.tasks
  const carry = isCarryName(id)
  const release = carry ? carryLabel(state ?? { projectKeys: {}, projectLabels: {} }, id) : ''
  const found = Object.entries(state?.fixes ?? {}).flatMap(([project, episodes]) => episodes.filter((each) => each.id === id).map((episode) => ({ project, episode })))[0]
  if (state === null || found === undefined) return { title: carry ? own.anyCarry(release) : own.anyFix, status: null, done: false, facts: [] }

  const { project, episode } = found
  const branch = state.config.projects[project]?.branch.trim() || 'main'
  const red = short(episode.red)
  const status = statusOf(episode)
  // The outcome is the row's status, not a fact of its own: the table shows it in its column.
  const facts = red === null ? [] : [{ label: carry ? own.head : own.red, value: red }]
  const commit = episode.end?.commit ?? null
  if (status === 'fixed' && commit !== null) facts.push({ label: own.fixCommit, value: short(commit)! })
  // Green at a commit past the red one: main was fixed outside the chain (BTN-1328).
  if (status === 'unneeded' && commit !== null && commit !== episode.red) facts.push({ label: own.greenAt, value: short(commit)! })
  if (status === 'carried' && episode.end?.commits !== undefined) facts.push({ label: own.commits, value: String(episode.end.commits) })
  return {
    title: carry ? own.carry(release, branch, red) : own.fix(branch, red),
    status: own.status[status],
    done: status === 'fixed' || status === 'unneeded' || status === 'carried',
    facts,
  }
}
