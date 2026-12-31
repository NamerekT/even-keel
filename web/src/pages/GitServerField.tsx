import { useId } from 'react'
import { say, t } from '../i18n/index.js'
import { Band } from '../ui/blocks.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { WholeText } from '../ui/WholeText.js'
import type { GitServer } from './gitServer.js'
import { FieldHead, HelpTip } from './settingsParts.js'
import '../tools/addPackage.css'
import './gitServerField.css'

interface GitServerFieldProps {
  server: GitServer
  /** The machine the project's folder is on. */
  from: string
  /** The clone is already in the folder: nothing is taken from the server. */
  spare: boolean
  /** The address typed for a project without one. */
  address: string
  onAddress: (address: string) => void
  disabled?: boolean
  /** The project wizard's field (BTN-2728); `blank` — "Add" was pressed with no address typed. */
  wizard?: { blank: boolean }
}

/** The wizard's field, which a press of "Add" jumps to by this id (`fieldOf`). */
const WIZARD_ID = 'wizard-server'

/**
 * The block "Git server" of the windows that connect a machine (BTN-2726) and of the project wizard (BTN-2728): the
 * address the project has there, or the field for an empty repository where it has none. An address it has is shown,
 * not edited.
 */
export function GitServerField({ server, from, spare, address, onAddress, disabled = false, wizard }: GitServerFieldProps) {
  const words = t.pool.source
  const own = useId()
  const id = wizard === undefined ? own : WIZARD_ID
  const { source, checked, recheck } = server
  const input = !spare && source?.state === 'noRemote'
  const blank = wizard?.blank === true && address.trim() === ''
  return (
    <div className={`${wizard === undefined ? 'add-package__field' : 'settings__field'} git-server`}>
      {wizard === undefined ? (
        <span className="add-package__label-row">
          <label className="add-package__label" htmlFor={input ? id : undefined}>
            {words.label}
          </label>
          <HelpTip text={words.tip} align="start" />
        </span>
      ) : (
        <FieldHead label={words.label} hint={words.wizardTip} htmlFor={input ? id : undefined} />
      )}
      {spare ? (
        <p className="git-server__state">{words.spare}</p>
      ) : source === null ? (
        <p className="git-server__state">{words.asking(from)}</p>
      ) : source.state === 'unreachable' ? (
        <Band
          tone="warn"
          action={
            <button type="button" id={wizard === undefined ? undefined : id} className="button button--small" disabled={disabled} onClick={recheck}>
              {t.wizard.checkAgain}
            </button>
          }
        >
          {source.notice.code === 'pool.offline' || source.notice.code === 'machines.offline' ? words.offline(from) : say(source.notice)}
        </Band>
      ) : source.state === 'noRemote' ? (
        <>
          <p className="git-server__state">{wizard === undefined ? words.noRemote(from) : words.wizardWhy}</p>
          <FieldStrip line={blank ? { tone: 'error', text: words.blank } : lineOf(address, checked, from)} wide>
            <input
              id={id}
              className={wizard === undefined ? 'add-package__input add-package__input--mono' : 'settings__text settings__text--mono'}
              aria-label={words.address}
              autoComplete="off"
              spellCheck={false}
              value={address}
              placeholder={words.placeholder}
              aria-invalid={blank || (checked !== undefined && checked !== 'empty') || undefined}
              disabled={disabled}
              onChange={(event) => onAddress(event.target.value)}
            />
          </FieldStrip>
        </>
      ) : source.state === 'none' ? null : (
        <>
          <WholeText text={source.address} path className="git-server__address" />
          {source.state === 'notPushed' && <p className="git-server__state">{words.notPushed(source.branch, from)}</p>}
        </>
      )}
    </div>
  )
}

/** What the typed address holds, as the strip under it; nothing while there is nothing typed. */
function lineOf(address: string, checked: GitServer['checked'], from: string): StripLine | null {
  if (address.trim() === '') return null
  if (checked === undefined) return { tone: 'plain', text: t.wizard.checking }
  if (checked === 'empty') return { tone: 'ok', text: t.pool.source.states.empty }
  return { tone: 'error', text: checked === 'denied' ? t.pool.source.denied(from) : t.pool.source.states[checked] }
}
