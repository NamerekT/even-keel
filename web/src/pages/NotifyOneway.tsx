import { useId, useState, type ReactNode } from 'react'
import { say, t } from '../i18n/index.js'
import { onewayTexts } from '../i18n/oneway-texts.js'
import { useCommand } from '../live/useCommand.js'
import { secretInput } from '../ui/secret.js'
import type { ChannelKindView } from './notifyKinds.js'
import { HelpTip } from './settingsParts.js'

type OnewayKind = 'ntfy' | 'discord' | 'slack' | 'webhook'

/** Our own drawings, not the services' logos. */
const ICONS: Record<OnewayKind, ReactNode> = {
  ntfy: (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="3" width="11" height="18" rx="2" />
      <path d="M10 18h3" />
      <circle cx="18" cy="6" r="2.5" />
    </svg>
  ),
  discord: (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 4h12v9H8l-5 4z" />
      <path d="M15 8h6v12l-4-3h-7v-4" />
    </svg>
  ),
  slack: (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10 3 8 21M16 3l-2 18M4 9h16M4 15h16" />
    </svg>
  ),
  webhook: (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 4C6 4 5 5 5 7v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3" />
      <path d="M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3" />
    </svg>
  ),
}

/** A topic nobody guesses: on ntfy.sh whoever knows a topic reads it. */
function freshTopic(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return `even-keel-${Array.from(bytes, (byte) => (byte % 36).toString(36)).join('')}`
}

/** A dialog field: its label and "?" over the control. */
function Field({ label, tip, children }: { label: string; tip?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="add-package__field">
      <span className="add-package__label-row">
        <label className="add-package__label" htmlFor={id}>
          {label}
        </label>
        {tip !== undefined && <HelpTip text={tip} align="start" />}
      </span>
      {children(id)}
    </div>
  )
}

const PLACEHOLDERS: Record<Exclude<OnewayKind, 'ntfy'>, string> = {
  discord: 'https://discord.com/api/webhooks/…',
  slack: 'https://hooks.slack.com/services/…',
  webhook: 'https://…',
}

/**
 * "New channel" → ntfy, Discord, Slack or "Webhook" (BTN-2035): the address (ntfy: the server, the topic, a token);
 * "Add" sends a test message and the channel is made only once it went through, a refusal says why here.
 */
function CreateOneway({ kind, onClose }: { kind: OnewayKind; onClose: () => void }) {
  const text = onewayTexts()
  const [server, setServer] = useState('')
  const [topic, setTopic] = useState(freshTopic)
  const [token, setToken] = useState('')
  const [url, setUrl] = useState('')
  const { send, sending, failure } = useCommand()
  const ready = kind === 'ntfy' ? topic.trim() !== '' : url.trim() !== ''
  return (
    <form
      className="add-package__form"
      onSubmit={(event) => {
        event.preventDefault()
        const body = kind === 'ntfy' ? { kind, server: server.trim(), topic: topic.trim(), token: token.trim() } : { kind, url: url.trim() }
        void send('notify/oneway/add', body).then((done) => done && onClose())
      }}
    >
      <div className="add-package__body">
        <p className="add-package__lead">
          {text[kind].lead} {text.oneWay}
        </p>
        {kind === 'ntfy' ? (
          <>
            <Field label={text.server}>
              {(id) => (
                <input id={id} className="add-package__input" type="url" autoComplete="off" placeholder="https://ntfy.sh" value={server} disabled={sending} onChange={(event) => setServer(event.target.value)} />
              )}
            </Field>
            <Field label={text.topic} tip={text.topicHint}>
              {(id) => (
                <input
                  id={id}
                  autoFocus
                  className="add-package__input add-package__input--mono"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  value={topic}
                  disabled={sending}
                  onChange={(event) => setTopic(event.target.value)}
                />
              )}
            </Field>
            <Field label={text.token} tip={text.tokenHint}>
              {(id) => (
                <input id={id} className="add-package__input add-package__input--mono" {...secretInput()} placeholder="tk_…" value={token} disabled={sending} onChange={(event) => setToken(event.target.value)} />
              )}
            </Field>
          </>
        ) : (
          <Field label={text.url} tip={text.urlHint}>
            {(id) => (
              <input
                id={id}
                autoFocus
                className="add-package__input add-package__input--mono"
                {...secretInput()}
                placeholder={PLACEHOLDERS[kind]}
                value={url}
                disabled={sending}
                onChange={(event) => setUrl(event.target.value)}
              />
            )}
          </Field>
        )}
      </div>
      {failure !== null && (
        <p role="alert" className="notice notice--error add-package__failure">
          {say(failure)}
        </p>
      )}
      <footer className="add-package__foot">
        {sending && <span className="notify-oneway__state">{text.adding}</span>}
        <span className="add-package__spacer" />
        <button type="button" className="button" disabled={sending} onClick={onClose}>
          {t.common.cancel}
        </button>
        <button type="submit" className="button button--primary" disabled={sending || !ready}>
          {text.add}
        </button>
      </footer>
    </form>
  )
}

const onewayView = (kind: OnewayKind): ChannelKindView => ({
  kind,
  icon: ICONS[kind],
  title: () => onewayTexts()[kind].title,
  hint: () => onewayTexts()[kind].hint,
  Create: ({ onClose }) => <CreateOneway kind={kind} onClose={onClose} />,
})

export const ONEWAY_VIEWS: readonly ChannelKindView[] = (['ntfy', 'discord', 'slack', 'webhook'] as const).map(onewayView)
