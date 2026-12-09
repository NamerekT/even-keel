import { notice, type Notice } from '../notice/notice.js'
import type { InstallSource, UpdateRecord, UpdateTarget } from './model.js'
import { compareVersions } from './release.js'

/**
 * What the blocked page says about stored state from a newer Even Keel (BTN-2019): the version to bring back and its
 * command, without the file's path, which stays in the log. A rollback after the update's target ran its storage steps
 * is named as such; otherwise the newest version `logs/update.json` names above this one, else the latest. Any other
 * refusal is shown as it is.
 */
export function shownReason(reason: Notice, record: UpdateRecord | null, current: string, source: InstallSource): Notice {
  if (reason.code !== 'storage.newer' && reason.code !== 'storage.newerDatabase') return reason
  const checkout = source === 'git'
  const target = newerOf(record, current)
  const command = recoveryCommand(target, checkout)
  if (target !== null && record !== null && rolledBack(record, target, current)) {
    return notice('storage.newerRolledBack', { from: current, to: target.version, command: command!, checkout })
  }
  const { version, known } = reason.params
  return notice('storage.newerShown', { version, known, ...(target !== null && { to: target.version }), ...(command !== undefined && { command }), checkout })
}

/**
 * What brings `target` back, a line a command: `even-keel update` of a package, the checkout of the tag and its build.
 * A checkout with no version to name gets none.
 */
export function recoveryCommand(target: UpdateTarget | null, checkout: boolean): string | undefined {
  if (!checkout) return target === null ? 'even-keel update' : `even-keel update ${target.version}`
  return target === null ? undefined : `git checkout ${target.tag}\nnpm ci\nnpm run build`
}

/** The newest version of an update or a revert above `current`: one of them has written the stored state. */
function newerOf(record: UpdateRecord | null, current: string): UpdateTarget | null {
  if (record === null || (record.mode !== 'update' && record.mode !== 'revert')) return null
  const from = record.from.tag === null ? null : { version: record.from.version, tag: record.from.tag }
  const above = [from, record.to].filter((each): each is UpdateTarget => each !== null && (compareVersions(each.version, current) ?? 0) > 0)
  return above.sort((a, b) => compareVersions(b.version, a.version) ?? 0)[0] ?? null
}

function rolledBack(record: UpdateRecord, target: UpdateTarget, current: string): boolean {
  return record.mode === 'update' && record.failed !== null && record.rollback !== null && record.to?.version === target.version && compareVersions(record.from.version, current) === 0
}
