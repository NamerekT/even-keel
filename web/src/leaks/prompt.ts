import type { LeakId } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import type { Sub } from '../i18n/leaks-window-ru.js'
import { NORM_OF } from './findings.js'
import type { Item } from './items.js'

/** How many of a finding's rows the prompt names; the rest are counted. */
const TOLD = 16

export interface PromptInput {
  id: LeakId
  /** The project's label. */
  project: string
  sub: Sub
  /** The norm as the page writes it. */
  norm: string
  items: readonly Item[]
  /** How many the finding counted, the listed ones included. */
  total: number
}

/** The text a person pastes into a new chat of the project: the finding with its worst rows, and what to do with it. */
export function promptOf({ id, project, sub, norm, items, total }: PromptInput): string {
  const { prompt } = t.leaks.window
  const told = items.filter((item) => item.prompt !== null)
  const rows = told.slice(0, TOLD).map((item) => `- ${item.prompt}`)
  // The rows the prompt leaves out on purpose are not "more".
  const more = Math.max(told.length, total - (items.length - told.length)) - rows.length
  return [
    prompt.head(project, t.leaks[id].title),
    prompt.found(sub.join('')),
    prompt.norm(t.leaks.normLabels[NORM_OF[id]], norm),
    ...(rows.length === 0 ? [] : ['', ...rows, ...(more > 0 ? [`- ${prompt.more(more)}`] : [])]),
    '',
    prompt.ask,
  ].join('\n')
}
