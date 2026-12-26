import { shortCommit } from '../ci/verdict.js'
import type { LaunchEntry } from './dispatcher.js'

/** The service log line for an entry of the launch journal. */
export function launchLine(entry: LaunchEntry): string {
  const { task, sessionId, reason, previous, blockers } = entry
  if (reason === undefined) return `chain: ${task} started in the session ${sessionId}`
  if (reason === 'skip' || reason === 'postpone') {
    const blocked = blockers !== undefined && blockers.length > 0 ? `, blocked by ${blockers.join(', ')}` : ''
    const why = `${reason}${blocked}${entry.unanswered === true ? ', unanswered in unattended mode' : ''}`
    return `chain: ${task} released (${why}), its session ${sessionId} is left as it is`
  }
  if (reason === 'landed') return `chain: ${task} landed, main is at ${entry.commit === undefined ? 'unknown' : shortCommit(entry.commit)}`
  if (reason === 'dropped') return `chain: ${task} dropped, main stays as it was`
  if (reason === 'unneeded') return `chain: ${task} found nothing to fix, main is green at ${entry.commit === undefined ? 'unknown' : shortCommit(entry.commit)}`
  if (reason === 'carried') return `chain: ${task} carried ${entry.commits ?? 'its'} commit(s) of the release`
  if (reason === 'answer') return `chain: ${task} resumed with the user's answer in the session ${sessionId}`
  if (reason === 'opened') return `chain: ${task} is out for review from the session ${sessionId}`
  if (reason === 'limitStop') return `chain: ${task} waits for its limit, Even Keel stopped the session ${sessionId}`
  if (reason === 'changeMachine') return `chain: ${task} goes to ${entry.to?.join(', ') ?? 'another machine'}, its session ${sessionId} asked for it`
  // An entry of a launch with the pull request feedback has no session before it.
  if (previous === undefined) return `chain: ${task} goes on by ${reason} in the session ${sessionId}`
  return `chain: ${task} handed over by ${reason} from the session ${previous} to ${sessionId}`
}
