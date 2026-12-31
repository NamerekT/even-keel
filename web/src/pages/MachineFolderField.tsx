import { useEffect, useState } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import type { FolderProbe } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { machineFolder, type FolderPick, type FolderPlace } from './machinePicks.js'
import { AddFolderHelp, RootSelect } from './RootSelect.js'
import './settings.css'
import './folderField.css'

const PROBE_DELAY_MS = 500

/**
 * A folder to ask a machine about (`machines/folder`): against the remote of a project not made yet, or against a
 * project's own remotes. `id` names its answer.
 */
export type FolderAsk = { id: string; machine: string; folder: string } & ({ remote: string } | { project: string })

export interface FolderAnswers {
  /** Each ask's answer by its `id`; absent while it is being asked. */
  answers: Record<string, FolderProbe | undefined>
  /** Asks the folder of `id` again: after something changed it on the machine (BTN-1806: remotes added). */
  again: (id: string) => void
}

/**
 * What each folder is now (BTN-1297, BTN-1298), asked of its machine a moment after it stops changing; an ask absent
 * from the answers is being asked.
 */
export function useFolderAnswers(asks: FolderAsk[]): FolderAnswers {
  const { read } = useLive()
  const [answers, setAnswers] = useState<Record<string, FolderProbe>>({})
  const [round, setRound] = useState(0)
  const keyed = asks.map(({ id, ...body }) => ({ id, body, key: JSON.stringify(body) }))
  const asked = JSON.stringify(keyed.map((each) => each.key))
  const again = (id: string) => {
    const key = keyed.find((each) => each.id === id)?.key
    if (key === undefined) return
    setAnswers(({ [key]: _, ...rest }) => rest)
    setRound((before) => before + 1)
  }
  useEffect(() => {
    const fresh = keyed.filter((each) => answers[each.key] === undefined)
    if (fresh.length === 0) return
    let live = true
    const timer = setTimeout(() => {
      for (const each of fresh) {
        read<FolderProbe>('machines/folder', each.body).then(
          (probe) => live && setAnswers((before) => ({ ...before, [each.key]: probe })),
          (error: unknown) => live && setAnswers((before) => ({ ...before, [each.key]: { state: 'taken', notice: noticeOf(error) } })),
        )
      }
    }, PROBE_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // The asks' keys stand for the asks; a round asks a dropped answer again.
  }, [asked, round])
  return { answers: Object.fromEntries(keyed.map((each) => [each.id, answers[each.key]])), again }
}

export interface MachineFolderFieldProps {
  /** The fields' labels: the name's field and the full path's. */
  labels: { folder: string; path: string }
  /** Its folders of projects (BTN-2126); none — not reported, so only a full path can be named. */
  place: FolderPlace
  pick: FolderPick
  /** The folder's name when none is typed: the hub's. */
  hubName: string
  probe: FolderProbe | undefined
  /** The folder cannot be checked now: no strip, the caller says why (BTN-2726). */
  unchecked?: boolean
  disabled?: boolean
  /** What to say under a full path asked for and left blank; absent — nothing yet. */
  lack?: string
  onChange: (patch: Partial<FolderPick>) => void
  /** Adds the remotes a clone there lacks (BTN-1806); absent — no button, as for a project not made yet. */
  onAddRemotes?: () => void
  /** Asks what the folder is once more: after a folder of projects was added on the machine itself (BTN-2126). */
  onRecheck: () => void
}

/**
 * A project's folder on a machine elsewhere (BTN-1297, BTN-1298): the machine's folder of projects — a pick where it
 * has several (BTN-2126) — and a name in it, or a full path behind "another folder…", and what is there now — free for
 * a clone, the project's clone to take, or taken with what to do. The folder decides between a clone and a clone
 * already there; there is no switch.
 */
export function MachineFolderField({ labels, place, pick, hubName, probe, unchecked = false, disabled = false, lack, onChange, onAddRemotes, onRecheck }: MachineFolderFieldProps) {
  const other = pick.other || place.root === null
  const folder = machineFolder(pick, place, hubName)
  const blank = other && folder === null ? lack : undefined
  const invalid = probe?.state === 'taken' || blank !== undefined || undefined
  const lacking = folder !== null && probe?.state === 'clone' && (probe.missing?.length ?? 0) > 0
  return (
    <>
      <FieldStrip line={blank !== undefined ? { tone: 'error', text: blank } : unchecked ? null : stripOf(folder, probe)} wide>
      {other ? (
        <input
          className="settings__text settings__text--mono"
          aria-label={labels.path}
          autoComplete="off"
          spellCheck={false}
          value={pick.path}
          placeholder={t.pool.wizard.pathPlaceholder}
          aria-invalid={invalid}
          disabled={disabled}
          onChange={(event) => onChange({ path: event.target.value })}
        />
      ) : (
        <span className="project-add__folder">
          <RootSelect place={place} picked={pick.root} disabled={disabled} onChange={(root) => onChange({ root })} />
          <input
            className="settings__text settings__text--mono project-add__name"
            aria-label={labels.folder}
            autoComplete="off"
            spellCheck={false}
            value={pick.folder}
            placeholder={hubName}
            aria-invalid={invalid}
            disabled={disabled}
            onChange={(event) => onChange({ folder: event.target.value })}
          />
        </span>
      )}
      </FieldStrip>
      {folder !== null && probe?.state === 'taken' && <AddFolderHelp notice={probe.notice} onRecheck={onRecheck} disabled={disabled} />}
      {lacking && onAddRemotes !== undefined && (
        <button type="button" className="link-button project-add__other" disabled={disabled} onClick={onAddRemotes}>
          {t.pool.wizard.addRemotes}
        </button>
      )}
      {place.root !== null && (
        <button type="button" className="link-button project-add__other" disabled={disabled} onClick={() => onChange({ other: !pick.other })}>
          {pick.other ? t.pool.wizard.rootFolder : t.creation.other}
        </button>
      )}
    </>
  )
}

/** What the folder is now, as the strip under it; nothing while there is no folder to ask about. */
function stripOf(folder: string | null, probe: FolderProbe | undefined): StripLine | null {
  if (folder === null) return null
  if (probe === undefined) return { tone: 'plain', text: t.wizard.checking }
  if (probe.state === 'taken') return { tone: 'error', text: say(probe.notice) }
  if (probe.state === 'clone' && (probe.missing?.length ?? 0) > 0 && probe.notice !== undefined) return { tone: 'warn', text: say(probe.notice) }
  return { tone: 'ok', text: probe.state === 'clone' && probe.notice !== undefined ? say(probe.notice) : t.pool.wizard.states[probe.state] }
}
