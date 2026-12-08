import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { say, t } from '../i18n/index.js'
import { telegramTexts } from '../i18n/telegram-texts.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { CommandBlock } from '../ui/blocks.js'
import { secretInput } from '../ui/secret.js'
import type { ChannelKindView } from './notifyKinds.js'
import { HelpTip } from './settingsParts.js'

/** A speech bubble: our own drawing, not the messenger's logo. */
function ChatIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M8 10h8" />
    </svg>
  )
}

/** A numbered step; one not reached yet is muted. */
function Step({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <li className={open ? 'notify-telegram__step' : 'notify-telegram__step notify-telegram__step--later'}>
      <div className="notify-telegram__body">{children}</div>
    </li>
  )
}

/**
 * "New channel" → "Telegram" (BTN-2034): the bot's token, "Start" in the chat through the link, the test button; then
 * "Connect". The dialog closed any other way drops the bot being connected.
 */
function CreateTelegram({ onClose }: { onClose: () => void }) {
  const text = telegramTexts()
  const { state, command } = useLive()
  const pending = state?.notify?.telegram ?? null
  const field = useId()
  const [token, setToken] = useState('')
  const { send, sending, failure } = useCommand()
  // The bot this dialog started connecting is dropped however it closes, ✕ and the backdrop too; one left by a reload
  // only by "Cancel".
  const started = useRef(false)
  const latest = useRef(command)
  latest.current = command
  const cancel = () => {
    started.current = false
    void latest.current('notify/telegram/cancel').catch(() => undefined)
  }
  useEffect(
    () => () => {
      if (started.current) cancel()
    },
    [],
  )
  const start = () =>
    void send('notify/telegram/start', { token: token.trim() }).then((done) => {
      if (done) started.current = true
    })
  const connect = () =>
    void send('notify/telegram/connect').then((done) => {
      if (!done) return
      started.current = false
      onClose()
    })
  return (
    <>
      <div className="add-package__body">
        <ol className="notify-telegram__steps">
          <Step open>
            <span className="notify-telegram__say">{text.tokenStep}</span>
            {pending !== null ? (
              <span className="notify-telegram__row">
                <span className="notify-health notify-health--ok">{text.bot(pending.bot)}</span>
                <span className="add-package__spacer" />
                <button
                  type="button"
                  className="link-button"
                  disabled={sending}
                  onClick={() => {
                    setToken('')
                    cancel()
                  }}
                >
                  {text.other}
                </button>
              </span>
            ) : (
              <form
                className="add-package__field"
                onSubmit={(event) => {
                  event.preventDefault()
                  start()
                }}
              >
                <span className="add-package__label-row">
                  <label className="add-package__label" htmlFor={field}>
                    {text.token}
                  </label>
                  <HelpTip text={text.noAddress} align="start" />
                </span>
                <span className="notify-telegram__row">
                  <input
                    id={field}
                    autoFocus
                    className="add-package__input add-package__input--mono"
                    {...secretInput()}
                    placeholder="123456789:AA…"
                    value={token}
                    disabled={sending}
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <button type="submit" className="button" disabled={sending || token.trim() === ''}>
                    {text.next}
                  </button>
                </span>
              </form>
            )}
          </Step>
          <Step open={pending !== null}>
            <span className="notify-telegram__say">{text.startStep}</span>
            {pending !== null && (
              <>
                <CommandBlock command={pending.link} copyLabel={text.copyLink} />
                <span className="notify-telegram__row">
                  <a className="link-button" href={pending.link} target="_blank" rel="noreferrer">
                    {text.open}
                  </a>
                  <span className="add-package__spacer" />
                  {pending.chat === null ? (
                    <span className="notify-health notify-health--unchecked">{text.waiting}</span>
                  ) : (
                    <span className="notify-health notify-health--ok">{text.chat(pending.chat)}</span>
                  )}
                </span>
              </>
            )}
          </Step>
          <Step open={pending?.chat != null}>
            <span className="notify-telegram__say">{text.tryStep}</span>
            {pending?.pressed === true && <span className="notify-health notify-health--ok">{text.pressed}</span>}
          </Step>
        </ol>
      </div>
      {failure !== null && (
        <p role="alert" className="notice notice--error add-package__failure">
          {say(failure)}
        </p>
      )}
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button
          type="button"
          className="button"
          disabled={sending}
          onClick={() => {
            cancel()
            onClose()
          }}
        >
          {t.common.cancel}
        </button>
        <button type="button" className="button button--primary" disabled={sending || pending?.chat == null} onClick={connect}>
          {text.connect}
        </button>
      </footer>
    </>
  )
}

export const TELEGRAM_VIEW: ChannelKindView = {
  kind: 'telegram',
  icon: <ChatIcon />,
  title: () => telegramTexts().title,
  hint: () => telegramTexts().hint,
  Create: CreateTelegram,
}
