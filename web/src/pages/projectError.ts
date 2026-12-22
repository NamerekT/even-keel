import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { completionNotices } from '../completion.js'
import { chainStatus } from '../state.js'
import { offProfile } from './profileOff.js'

/**
 * The error a project shows on the home page, on its card and in its row alike. A turned-off profile is a choice, not a
 * fault: its project shows none (BTN-830).
 */
export function projectError(state: EvenKeelState, project: string): Notice | null {
  if (offProfile(state, project) !== null) return null
  const status = chainStatus(state.chain, project)
  return state.chain.projects[project]?.error ?? (status.kind === 'paused' ? status.error : null) ?? completionNotices(state, project)[0] ?? null
}
