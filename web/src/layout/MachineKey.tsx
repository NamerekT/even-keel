import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { say, t } from '../i18n/index.js'
import { keySources } from '../keySources.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { CheckIcon, CloseIcon } from '../ui/icons.js'
import { secretInput } from '../ui/secret.js'
import { AgentIcon } from './accountParts.js'
import { KeyFromElsewhere, placeLabel, type PickedKey } from './KeyFromElsewhere.js'
import '../tools/addPackage.css'
import './accountAdd.css'

/** The agents an API key on a machine is for, in the order of the hub's add dialog. */
export const MACHINE_KEY_AGENTS = ['claude', 'codex', 'opencode'] as const

interface Props {
  /** Over the fields: the provider's way cards (`MachineWays`), whose texts then name the field and the action. */
  head?: ReactNode
  /** OpenCode Go's `opencode-go` (BTN-1999). */
  provider?: string
  label?: string
  /** The "?" of the key's label. */
  help?: string
  action?: string
  machine: { id: string; name: string }
  /** The agents to pick from; one — no pick. */
  agents: readonly string[]
  /** The machine's folder the key is for (its signed-out row): no name, the hub puts the key in place or makes a folder of its name. */
  folder?: string
  busy: boolean
  onAdded: () => void
  back?: () => void
  /** One more button of the footer, at its left (the folder's removal). */
  extra?: ReactNode
}

const gets = (agent: string): string => (t.machinePanel.view.keyGets as Record<string, string>)[agent] ?? ''

/** A picked key as its field shows it: dots, then its tail with no space between, as a key looks. */
const pickedValue = (tail: string): string => '•'.repeat(12) + tail

/**
 * An API key for a machine elsewhere (BTN-1684): `machines/key` sends it to the machine, which checks it with the
 * provider and keeps it in its own folder; the refusal shows under the field. A key taken from another place
 * (EKR-155) goes by `machines/sharedKey`: the hub reads it there itself, the page never sees it.
 */
export function MachineKeyForm({ head, provider, label, help, action, machine, agents, folder, busy, onAdded, back, extra }: Props) {
  const view = t.machinePanel.view
  const group = useId()
  const keyId = useId()
  const nameId = useId()
  const { send, sending, failure } = useCommand()
  const [agent, setAgent] = useState(agents[0] ?? 'claude')
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<PickedKey | null>(null)
  const keyField = useRef<HTMLInputElement>(null)
  const { state } = useLive()
  const places = state === null ? [] : keySources(state, machine.id, agent, provider)
  const working = busy || sending
  const token = agent === 'copilot'
  const ready = !working && (picked !== null || key.trim() !== '')

  const pickAgent = (next: string) => {
    setAgent(next)
    setPicked(null)
  }
  const pick = (next: PickedKey) => {
    setPicked(next)
    if (folder === undefined) setName(next.key.name)
  }
  const typeInstead = () => {
    setPicked(null)
    requestAnimationFrame(() => keyField.current?.focus())
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const rest = { name, ...(folder !== undefined && { folder }), ...(provider !== undefined && { provider }) }
    const sent = picked === null
      ? await send('machines/key', { machine: machine.id, agent, key, ...rest })
      : await send('machines/sharedKey', { machine: machine.id, agent, from: picked.key.from, ...(picked.place.place !== 'hub' && { fromMachine: picked.place.place }), ...rest })
    if (sent) onAdded()
  }

  return (
    <form className="add-package__form" onSubmit={(event) => void submit(event)}>
      <div className="add-package__body">
        {head ?? <p className="add-package__lead">{folder === undefined ? view.keyLead(machine.name) : view.keyFolderLead(machine.name)}</p>}
        {agents.length > 1 && (
          <fieldset className="add-package__field">
            <legend className="add-package__label add-package__legend">{view.keyAgent}</legend>
            <div className="account-add__ways">
              {agents.map((each) => (
                <label key={each} className="account-add__way">
                  <input type="radio" name={group} value={each} checked={each === agent} onChange={() => pickAgent(each)} />
                  <span className="account-add__way-icon"><AgentIcon agent={each} /></span>
                  <span className="account-add__way-title">{t.account.agents[each as keyof typeof t.account.agents]}</span>
                  <span className="account-add__way-check"><CheckIcon /></span>
                  <span className="account-add__way-gets">{gets(each)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="add-package__field">
          <span className="add-package__label-row">
            <label className="add-package__label" htmlFor={keyId}>{label ?? (agents.length > 1 ? t.addAccount.key.key : gets(agent) || t.addAccount.key.key)}</label>
            {help !== undefined && help !== '' && <HelpTip text={help} align="start" />}
            {places.length > 0 && (
              <span className="key-from__links">
                {picked !== null && <button type="button" className="link-button" disabled={working} onClick={typeInstead}>{token ? view.keyFromTypeToken : view.keyFromType}</button>}
                <KeyFromElsewhere places={places} token={token} kinds={agent === 'opencode' && provider === undefined} disabled={working} onPick={pick} />
              </span>
            )}
          </span>
          <FieldStrip line={failure !== null ? { tone: 'error', text: say(failure) } : picked === null ? null : { tone: 'plain', text: view.keyFromPicked(token, picked.key.name, picked.place.place === 'hub' ? null : placeLabel(picked.place)) }} fold wide>
            {picked === null ? (
              <input
                ref={keyField}
                className="add-package__input add-package__input--mono"
                {...secretInput()}
                id={keyId}
                value={key}
                aria-invalid={failure !== null}
                onChange={(event) => setKey(event.target.value)}
                autoFocus={head === undefined}
              />
            ) : (
              <input className="add-package__input add-package__input--mono" id={keyId} value={pickedValue(picked.key.tail)} readOnly aria-invalid={failure !== null} />
            )}
          </FieldStrip>
        </div>
        {folder === undefined && (
          <div className="add-package__field">
            <label className="add-package__label" htmlFor={nameId}>{t.addAccount.name}</label>
            <input className="add-package__input" id={nameId} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" spellCheck={false} />
          </div>
        )}
      </div>
      <footer className="add-package__foot">
        {back !== undefined && (
          <button type="button" className="button" disabled={working} onClick={back}>
            ← {t.account.back}
          </button>
        )}
        {extra}
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary" disabled={!ready}>
          {action ?? (folder === undefined ? view.keyAdd : view.keySave)}
        </button>
      </footer>
    </form>
  )
}

/** The key form of a machine's signed-out folder in a window of its own (its row's "Enter key", the way dialog's "API key"). */
export function MachineKeyDialog({ machine, agent, folder, busy, onClose, extra }: {
  machine: { id: string; name: string }
  agent: string
  folder: string
  busy: boolean
  onClose: () => void
  extra?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  return (
    <dialog ref={dialog} className="add-package add-package--narrow" aria-labelledby={heading} {...backdrop}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">{t.machinePanel.view.keyFolderTitle(folder, machine.name)}</h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <MachineKeyForm machine={machine} agents={[agent]} folder={folder} busy={busy} onAdded={onClose} extra={extra} />
      </div>
    </dialog>
  )
}
