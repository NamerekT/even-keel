import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { PoolMachine, ProjectHome, ProjectPool } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { HelpTip } from './settingsParts.js'
import { Select, type SelectOption } from '../ui/Select.js'
import { folderBlocked, lastFolder, machineFolder, NEW_FOLDER, type FolderPick } from './machinePicks.js'
import { MachineFolderField, useFolderAnswers } from './MachineFolderField.js'
import { GitServerField } from './GitServerField.js'
import { hubPlaceOf, sendOf, useGitServer } from './gitServer.js'
import { AddFolderHelp } from './RootSelect.js'
import '../tools/addPackage.css'
import { CloseIcon } from '../ui/icons.js'
import './projectMachines.css'

/** A machine as the pick lists it: its name, and one off the link marked by a hollow lamp whose tip says so (BTN-1381). */
export function machineOption(machine: Pick<ProjectPool['others'][number], 'id' | 'name' | 'online'>): SelectOption {
  if (machine.online) return { value: machine.id, label: machine.name }
  return {
    value: machine.id,
    label: machine.name,
    aside: <span className="pool__lamp" role="img" aria-label={t.pool.offline} title={t.pool.offline} />,
    keywords: t.pool.offline,
  }
}

/** What was picked and typed in the window: it opens with it again after Cancel of its job (BTN-2726). */
export interface ConnectDraft {
  machine: string
  place: FolderPick
  address: string
  copyFrom: string
}

/**
 * "Connect a machine" of a project's section "Machines" (BTN-1271): a machine of the hub not in the pool, and its folder
 * of the project — free, and the project is cloned there, or holding its clone, taken as it is (BTN-1298). A project
 * with no address on a git server, or without its main branch there, is sent there first (BTN-2726). The checks run as a
 * job in its own window; the hub's own machine with a folder of the project needs none and is only turned on. `hubOn` —
 * the window of the hub's switch where the hub has no folder: the one machine of `others`.
 */
export function ConnectMachineDialog({
  project,
  others,
  pooled = [],
  home,
  hubOn = false,
  draft,
  onClose,
  onStarted,
}: {
  project: string
  others: ProjectPool['others']
  /** The pool's machines: one elsewhere with values of its own in the project may give them to the new one (BTN-994). */
  pooled?: PoolMachine[]
  /** Where the project lives while the hub has no folder of it. */
  home?: ProjectHome
  hubOn?: boolean
  draft?: ConnectDraft
  onClose: () => void
  onStarted: (draft: ConnectDraft) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const machineId = useId()
  const copyId = useId()
  const sources = pooled.filter((each) => !each.own && Object.keys(each.settings).length > 0)
  const [copyFrom, setCopyFrom] = useState(draft?.copyFrom ?? '')
  const { send, sending, failure } = useCommand()
  const [machine, setMachine] = useState(draft?.machine ?? others[0]?.id ?? '')
  const chosen = others.find((each) => each.id === machine)
  const own = chosen?.own === true
  // The hub's folder is the project's repository; with one there is nothing to name.
  const hub = own && home !== undefined
  const fields = chosen !== undefined && (!own || hub)
  const [place, setPlace] = useState<FolderPick>(draft?.place ?? NEW_FOLDER)
  const [address, setAddress] = useState(draft?.address ?? '')
  const hubFolder = hub ? hubPlaceOf(chosen.folder ?? '') : null
  const folderPlace = hubFolder?.place ?? chosen ?? { root: null }
  const hubName = hubFolder?.name ?? lastFolder(chosen?.folder ?? '')
  const folder = fields ? machineFolder(place, folderPlace, hubName) : null
  const server = useGitServer(fields ? { project, machine } : null, address)
  const state = server.source?.state
  // The folder is checked against the addresses read where the project lives: with that machine off the link there is
  // nothing to check it against, and the block "Git server" says so.
  const unreachable = state === 'unreachable'
  const folders = useFolderAnswers(folder === null || state === undefined || unreachable ? [] : [{ id: machine, machine, folder, project }])
  const probe = folders.answers[machine]
  const clone = probe?.state === 'clone'
  const git = fields ? sendOf(server.source, server.checked, address, clone) : {}
  const needsSend = !clone && (state === 'noRemote' || state === 'notPushed')
  // The hub's window always says where the project comes from; another machine's only where something is left to do.
  const serverShown = hub || needsSend || unreachable
  const from = home?.name ?? pooled.find((each) => each.own)?.name ?? others.find((each) => each.own)?.name ?? ''
  // The folder decides between a clone and a clone already there (BTN-1298): one taken holds "Connect".
  const blocked = chosen === undefined || git === null || (fields && folderBlocked(place, folderPlace, probe))
  const backdrop = useBackdropClose(dialog, onClose)

  useLayoutEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  const pick = (id: string) => {
    setMachine(id)
    setPlace(NEW_FOLDER)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (blocked || sending) return
    const started = !fields
      ? await send('machines/enable', { project, machine, enabled: true })
      : await send('machines/connect', { project, machine, ...(folder !== null && { folder }), ...(!own && copyFrom !== '' && { copyFrom }), ...git })
    if (started) onStarted({ machine, place, address, copyFrom })
  }
  const addRemotes = async () => {
    if (folder === null || sending) return
    if (await send('machines/remotes', { project, machine, folder })) folders.again(machine)
  }
  const words = t.pool.hubOn
  const label = needsSend ? (hub ? words.sendAndTurnOn : words.sendAndConnect) : hub ? words.submit : t.pool.dialog.submit

  // Out of the settings' form: a form inside a form is invalid, and its submit would save the settings.
  return createPortal(
    <dialog
      ref={dialog}
      className="add-package connect-machine"
      aria-labelledby={heading}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <form className="add-package__frame add-package__form" onSubmit={(event) => void submit(event)}>
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">
            {hubOn ? words.title(chosen?.name ?? '') : t.pool.dialog.title}
          </h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body">
          {!hubOn && (
            <div className="add-package__field">
              <label className="add-package__label" htmlFor={machineId}>
                {t.pool.dialog.machine}
              </label>
              <Select
                id={machineId}
                className="add-package__input"
                value={machine}
                options={others.map(machineOption)}
                onChange={pick}
              />
            </div>
          )}
          {own && !hub && <p className="connect-machine__own">{t.pool.dialog.ownNote}</p>}
          {fields && (
            <>
              <div className="add-package__field">
                <span className="add-package__label-row">
                  <span className="add-package__label">{t.pool.dialog.folder}</span>
                  <HelpTip text={hub ? words.folderTip : `${t.pool.dialog.pathHint} ${t.pool.dialog.checks}`} align="start" />
                </span>
                <div className="machine-folder">
                  <MachineFolderField
                    labels={{ folder: t.pool.wizard.folderOf(chosen.name), path: t.pool.wizard.pathOf(chosen.name) }}
                    place={folderPlace}
                    pick={place}
                    hubName={hubName}
                    probe={probe}
                    unchecked={unreachable}
                    disabled={sending}
                    onChange={(patch) => setPlace({ ...place, ...patch })}
                    onAddRemotes={own ? undefined : () => void addRemotes()}
                    onRecheck={() => folders.again(machine)}
                  />
                </div>
              </div>
              {serverShown && <GitServerField server={server} from={from} spare={clone} address={address} onAddress={setAddress} disabled={sending} />}
              {!own && sources.length > 0 && (
                <div className="add-package__field">
                  <span className="add-package__label-row">
                    <label className="add-package__label" htmlFor={copyId}>
                      {t.pool.dialog.copy}
                    </label>
                    <HelpTip text={t.pool.dialog.copyHint} align="start" />
                  </span>
                  <Select
                    id={copyId}
                    className="add-package__input"
                    value={copyFrom}
                    options={[{ value: '', label: t.pool.dialog.copyNone }, ...sources.map((each) => ({ value: each.id, label: t.pool.dialog.copyFrom(each.name) }))]}
                    onChange={setCopyFrom}
                  />
                </div>
              )}
            </>
          )}
        </div>
        {failure !== null && (
          <div role="alert" className="notice notice--error add-package__failure">
            {say(failure)}
            <AddFolderHelp notice={failure} />
          </div>
        )}
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={onClose}>
            {t.pool.dialog.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={blocked || sending} aria-busy={sending || undefined}>
            {label}
          </button>
        </footer>
      </form>
    </dialog>,
    document.body,
  )
}
