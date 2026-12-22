import { useState } from 'react'
import type { KeptSecretView } from '../../../src/secret-requests/store.js'
import { formatFullTime, formatStamp } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Band } from '../ui/blocks.js'
import { CloseIcon } from '../ui/icons.js'
import { secretInput } from '../ui/secret.js'
import { Tipped } from '../ui/Tipped.js'
import './secretBanner.css'

/**
 * The secrets sessions of the project were given (BTN-2075): a name, how long it lives, what it is for (BTN-2190),
 * when it was given, the addresses a session's browser types it on, each taken off by its button (BTN-2210), "Replace"
 * and "Remove". The values never reach the page; a new one goes to the service and is not shown back.
 */
export function KeptSecrets({ project, secrets }: { project: string; secrets: readonly KeptSecretView[] }) {
  const { send, sending, failure } = useCommand()
  const [editing, setEditing] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const words = t.session.chat.secret.kept
  const now = new Date()
  const close = () => {
    setEditing(null)
    setValue('')
  }
  const save = async (name: string) => {
    if (value !== '' && (await send('secret/replace', { project, name, value }))) close()
  }
  return (
    <>
      <ul className="kept-secrets">
        {secrets.map((secret) => (
          <li key={secret.name} className="kept-secrets__row">
            <span className="kept-secrets__head">
              <span className="kept-secrets__name">
                <strong>{secret.name}</strong>
                <Tipped inline tip={words.scopeTip[secret.scope]}>
                  <span className="tag">{words.scopes[secret.scope]}</span>
                </Tipped>
              </span>
              {(secret.label !== undefined || secret.service !== undefined) && (
                <span className="kept-secrets__about">
                  {secret.label !== undefined && <span>{secret.label}</span>}
                  {secret.service !== undefined && <span>{secret.service}</span>}
                </span>
              )}
              <Tipped inline align="start" tip={formatFullTime(secret.createdAt)}>
                <span className="kept-secrets__when">{words.given(formatStamp(secret.createdAt, now))}</span>
              </Tipped>
            </span>
            {editing === secret.name ? (
              <span className="kept-secrets__edit">
                <input
                  className="secret-ask__field"
                  {...secretInput()}
                  aria-label={words.newValue(secret.name)}
                  placeholder={words.newValue(secret.name)}
                  autoFocus
                  value={value}
                  disabled={sending}
                  onChange={(event) => setValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') close()
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    void save(secret.name)
                  }}
                />
                <button type="button" className="button button--small" disabled={sending} onClick={close}>
                  {words.cancel}
                </button>
                <button type="button" className="button button--small button--primary" disabled={sending || value === ''} onClick={() => void save(secret.name)}>
                  {words.save}
                </button>
              </span>
            ) : (
              <span className="kept-secrets__actions">
                <button
                  type="button"
                  className="button button--small"
                  disabled={sending}
                  onClick={() => {
                    setValue('')
                    setEditing(secret.name)
                  }}
                >
                  {words.replace}
                </button>
                <button type="button" className="button button--small" disabled={sending} onClick={() => void send('secret/remove', { project, name: secret.name })}>
                  {words.remove}
                </button>
              </span>
            )}
            {secret.origins !== undefined && (
              <span className="kept-secrets__origins">
                <span className="kept-secrets__when">{words.typedOn}</span>
                {secret.origins.map((origin) => (
                  <span key={origin} className="kept-secrets__origin">
                    <span>{origin}</span>
                    <Tipped inline tip={words.unbindTip}>
                      <button
                        type="button"
                        className="icon-button icon-button--dense"
                        aria-label={words.unbind(origin)}
                        disabled={sending}
                        onClick={() => void send('secret/unbind', { project, name: secret.name, origin })}
                      >
                        <CloseIcon />
                      </button>
                    </Tipped>
                  </span>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
      {failure !== null && <Band tone="error">{say(failure)}</Band>}
    </>
  )
}
