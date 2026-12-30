import { useId, useState, type ReactNode, type Ref } from 'react'
import { t } from '../i18n/index.js'
import { HelpTip } from '../pages/settingsParts.js'
import { CommandBlock } from '../ui/blocks.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { Fold } from '../ui/Fold.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { secretInput } from '../ui/secret.js'

/** Under a token refused as of an account already here: puts it into that account's folder (BTN-2711). */
export function KeepToken({ account, disabled, onKeep }: { account: string; disabled: boolean; onKeep: () => void }) {
  return (
    <div className="account__actions">
      <button type="button" className="button" disabled={disabled} onClick={onKeep}>
        {t.addAccount.keepFor(account)}
      </button>
    </div>
  )
}

/** Prints nothing without a terminal: run by hand for a paste, or by Even Keel under a pseudo-terminal (BTN-2562). */
const SETUP_TOKEN = 'claude setup-token'

interface Props {
  label: string
  /** The "?" of the label. */
  help?: string
  /** Links at the label's end: a key taken from another place. */
  links?: ReactNode
  value: string
  onChange: (value: string) => void
  /** What the strip under the field says: the refusal of what was pasted, or where a picked key is from. */
  line: StripLine | null
  /** A value that is shown, not typed: a picked key's tail. */
  shown?: boolean
  inputRef?: Ref<HTMLInputElement>
  autoFocus?: boolean
}

/** The one field of a secret: an API key, a GitHub token or a long token. */
export function SecretField({ label, help, links, value, onChange, line, shown = false, inputRef, autoFocus }: Props) {
  const id = useId()
  const invalid = line?.tone === 'error'
  return (
    <div className="add-package__field">
      <span className="add-package__label-row">
        <label className="add-package__label" htmlFor={id}>{label}</label>
        {help !== undefined && help !== '' && <HelpTip text={help} align="start" />}
        {links}
      </span>
      <FieldStrip line={line} fold wide>
        {shown ? (
          <input className="add-package__input add-package__input--mono" id={id} value={value} readOnly aria-invalid={invalid} />
        ) : (
          <input
            ref={inputRef}
            className="add-package__input add-package__input--mono"
            {...secretInput()}
            id={id}
            value={value}
            aria-invalid={invalid}
            onChange={(event) => onChange(event.target.value)}
            autoFocus={autoFocus}
          />
        )}
      </FieldStrip>
    </div>
  )
}

/**
 * The long token of `claude setup-token`: the command that issues it, with why in `note`, and the field to paste it.
 * Where Even Keel issues it itself (`issue`, its words), they stand folded under it.
 */
export function TokenFields({ issue, label = t.account.newKey.longToken, help, note, value, onChange, error, keep, autoFocus }: {
  issue?: { lead: string; help?: string }
  label?: string
  help?: string
  note?: string
  value: string
  onChange: (value: string) => void
  error: string | null
  /** The refusal's own way on, under the field. */
  keep?: ReactNode
  autoFocus?: boolean
}) {
  // Read once: a fold that follows the field would close as it is cleared.
  const [typed] = useState(value !== '')
  const paste = (
    <>
      {note === undefined ? <CommandBlock command={SETUP_TOKEN} /> : (
        <div className="add-package__field">
          <span className="add-package__label-row">
            <span className="add-package__label">{t.addAccount.sign.command}</span>
            <HelpTip text={note} align="start" />
          </span>
          <CommandBlock command={SETUP_TOKEN} />
        </div>
      )}
      <SecretField label={label} help={help} value={value} onChange={onChange} autoFocus={autoFocus} line={error === null ? null : { tone: 'error', text: error }} />
      {keep}
    </>
  )
  if (issue === undefined) return paste
  return (
    <>
      <p className="add-package__lead">
        {issue.lead}
        {issue.help !== undefined && <HelpTip text={issue.help} align="start" />}
      </p>
      <Fold summary={t.addAccount.sign.paste} defaultOpen={typed}>
        <div className="account-add__paste-body">{paste}</div>
      </Fold>
    </>
  )
}
