import { useEffect, useId, useRef, useState } from 'react'
import type { ChannelHealth, NotifyChannel, PushChannelView } from '../../../src/notify/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { notifyTexts } from '../i18n/notify-texts.js'
import { useCommand } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { CloseIcon, PlusIcon } from '../ui/icons.js'
import { MoreMenu } from '../ui/MoreMenu.js'
import { Tipped } from '../ui/Tipped.js'
import { CHANNEL_VIEWS, channelIcon, channelView, type ChannelKindView } from './notifyKinds.js'
import { Section } from './settingsParts.js'

const UNCHECKED: ChannelHealth = { state: 'unchecked', error: null, at: null }

/** "Channels": a card per channel in a grid, as the home page's project cards, and "+ Channel" in the block's head. */
export function NotifyChannels({ state, channels }: { state: EvenKeelState; channels: readonly NotifyChannel[] }) {
  const [adding, setAdding] = useState(false)
  const text = notifyTexts()
  const add = (
    <button type="button" className="button button--small" aria-haspopup="dialog" onClick={() => setAdding(true)}>
      <PlusIcon />
      {text.add}
    </button>
  )
  return (
    <Section title={text.channels} hint={text.channelsHint} aside={channels.length > 0 ? add : undefined}>
      {channels.length === 0 ? (
        <div className="notify__empty">
          <p className="notify__empty-text">{text.empty}</p>
          {add}
        </div>
      ) : (
        <div className="notify-cards">
          {channels.map((channel) => (
            <ChannelCard key={channel.id} channel={channel} health={state.notify?.health[channel.id] ?? UNCHECKED} push={state.notify?.push[channel.id]} />
          ))}
        </div>
      )}
      {adding && <NewChannel kinds={CHANNEL_VIEWS.filter((each) => offered(each, state, channels))} onClose={() => setAdding(false)} />}
    </Section>
  )
}

/** A kind the service sends through, unless it is single and its channel is there. */
const offered = (kind: ChannelKindView, state: EvenKeelState, channels: readonly NotifyChannel[]): boolean =>
  (state.notify?.kinds.includes(kind.kind) ?? false) && !(kind.single === true && channels.some((each) => each.kind === kind.kind))

function ChannelCard({ channel, health, push }: { channel: NotifyChannel; health: ChannelHealth; push: PushChannelView | undefined }) {
  const text = notifyTexts()
  const Own = channelView(channel.kind)?.Card
  const { send, sending } = useCommand()
  const remove = useCommand()
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const word = <span className={`notify-health notify-health--${health.state}`}>{text.health[health.state]}</span>
  return (
    <article className="notify-card">
      <header className="notify-card__head">
        <h4 className="notify-card__name">{channel.name}</h4>
        <span className="notify-card__icon">{channelIcon(channel.kind)}</span>
      </header>
      <div className="notify-card__body">
        {Own !== undefined ? <Own channel={channel} push={push} /> : channel.address !== '' && <span className="notify-card__address">{channel.address}</span>}
        {/* A kind's own part says "on here" with the green lamp; its health shows only when it is not that. */}
        {(Own === undefined || health.state !== 'ok') && (health.error === null ? word : <Tipped tip={say(health.error)} inline focusable>{word}</Tipped>)}
      </div>
      <footer className="notify-card__foot">
        <button type="button" className="button button--small" disabled={sending} onClick={() => void send('notify/channel/test', { channel: channel.id })}>
          {text.check}
        </button>
        <MoreMenu
          label={text.more(channel.name)}
          items={[
            { label: text.rename, pick: () => setRenaming(true) },
            { label: text.remove, danger: true, pick: () => setRemoving(true) },
          ]}
        />
      </footer>
      {renaming && <RenameChannel channel={channel} onClose={() => setRenaming(false)} />}
      {removing && (
        <ConfirmDialog
          title={text.remove}
          question={text.removeQuestion(channel.name)}
          confirm={text.remove}
          cancel={t.common.cancel}
          busy={remove.sending}
          failure={remove.failure === null ? undefined : say(remove.failure)}
          onConfirm={() => void remove.send('notify/channel/remove', { channel: channel.id }).then((done) => done && setRemoving(false))}
          onClose={() => setRemoving(false)}
        />
      )}
    </article>
  )
}

function RenameChannel({ channel, onClose }: { channel: NotifyChannel; onClose: () => void }) {
  const text = notifyTexts()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const field = useId()
  const [name, setName] = useState(channel.name)
  const { send, sending, failure } = useCommand()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="add-package add-package--narrow"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <form
        className="add-package__frame"
        onSubmit={(event) => {
          event.preventDefault()
          void send('notify/channel/rename', { channel: channel.id, name: name.trim() }).then((done) => done && onClose())
        }}
      >
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">
            {text.rename}
          </h2>
        </header>
        <div className="add-package__body">
          <div className="add-package__field">
            <label className="add-package__label" htmlFor={field}>
              {text.name}
            </label>
            <input id={field} autoFocus className="add-package__input" autoComplete="off" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
        </div>
        {failure !== null && (
          <p role="alert" className="notice notice--error add-package__failure">
            {say(failure)}
          </p>
        )}
        <footer className="add-package__foot">
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={sending} onClick={onClose}>
            {t.common.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={sending || name.trim() === ''}>
            {t.common.apply}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

/** "New channel": a tile per kind this version has, then the kind's own steps. */
function NewChannel({ kinds, onClose }: { kinds: readonly ChannelKindView[]; onClose: () => void }) {
  const text = notifyTexts()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const [picked, setPicked] = useState<ChannelKindView | null>(null)
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="add-package add-package--narrow"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">
            {picked === null ? text.addTitle : picked.title()}
          </h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {picked !== null ? (
          <picked.Create onClose={onClose} />
        ) : kinds.length === 0 ? (
          <div className="add-package__body">
            <p className="add-package__empty">{text.noKinds}</p>
          </div>
        ) : (
          <div className="add-package__kinds">
            {kinds.map((kind) => (
              <button key={kind.kind} type="button" className="add-package__kind" onClick={() => setPicked(kind)}>
                <span className="add-package__kind-icon">{kind.icon}</span>
                <span className="add-package__kind-title">{kind.title()}</span>
                <span className="add-package__kind-desc">{kind.hint()}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  )
}
