import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { cardTask, chainProgress, projectTasks } from '../state.js'
import { type EmptyCard, emptyCard } from '../ui/memes.js'

/** Why the project has no task to show; `null` — it has one or the chain is not read yet. */
function emptyKind(state: EvenKeelState, project: string): EmptyCard | null {
  const order = state.chain.projects[project]
  if (order === undefined || cardTask(state, project) !== null) return null
  return emptyCard(chainProgress(projectTasks(state, project), order))
}

/** What to do about a project with nothing to run: file tasks or ready them in the tracker; `null` — it has tasks, held ones too. */
export function emptyCall(state: EvenKeelState, project: string): string | null {
  const kind = emptyKind(state, project)
  return kind === null || kind === 'held' ? null : t.project.emptyCall[kind]
}
