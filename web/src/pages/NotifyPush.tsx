import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { NotifyChannel, PushChannelView, PushDeviceView } from '../../../src/notify/model.js'
import { say, t } from '../i18n/index.js'
import { pushTexts } from '../i18n/push-texts.js'
import { useCommand } from '../live/useCommand.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import type { ChannelKindView } from './notifyKinds.js'
import { Switch } from './settingsParts.js'
import { useThisBrowser, type PushSupport } from './webPush.js'

type ThisBrowser = ReturnType<typeof useThisBrowser>

/** A phone in front of a monitor: our own drawing. */
function DevicesIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 11H2.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1V6" />
      <path d="M5 13.5h3" />
      <rect x="10" y="7.5" width="4.5" height="7" rx="1" />
    </svg>
  )
}

/** On an iPhone or iPad only the Home Screen app subscribes, and it shows no buttons. */
const APPLE_MOBILE = new Set(['iPhone', 'iPad'])

const deviceLine = (device: PushDeviceView): string =>
  APPLE_MOBILE.has(device.system) ? pushTexts().homeScreen : pushTexts().on(device.browser, device.system || '?')

/** Why this browser cannot take pushes, with the way out in its tip. */
function Reason({ support }: { support: Exclude<PushSupport, 'ok'> }) {
  const text = pushTexts()
  return (
    <Tipped tip={text.reasonTip[support]} inline focusable>
      <span className="notify-push__reason">{text.reason[support]}</span>
    </Tipped>
  )
}

/** The card's body: the devices behind a link, and this browser's switch. */
function PushCard({ channel, push }: { channel: NotifyChannel; push: PushChannelView | undefined }) {
  const text = pushTexts()
  const here = useThisBrowser()
  const [listing, setListing] = useState(false)
  const id = useId()
  const devices = push?.devices ?? []
  const on = here.device != null && devices.some((each) => each.id === here.device)
  return (
    <>
      <button type="button" className="link-button notify-push__devices" aria-haspopup="dialog" onClick={() => setListing(true)}>
        {devices.length === 0 ? text.noDevices : text.devices(devices.length)}
      </button>
      {here.device === undefined ? null : !on && here.support !== 'ok' ? (
        <Reason support={here.support} />
      ) : (
        <div className="notify-push__here">
          <label htmlFor={id} className={on ? undefined : 'notify-push__off'}>
            {here.app ? text.thisApp : text.thisBrowser}
          </label>
          <Switch
            id={id}
            checked={on}
            disabled={here.busy || push === undefined}
            onChange={(next) => void (next ? here.enable(push?.key ?? null) : here.disable())}
          />
        </div>
      )}
      {here.failure !== null && !listing && (
        <p role="alert" className="notify-push__failure">
          {here.failure}
        </p>
      )}
      {listing && <PushDevices channel={channel} devices={devices} here={on ? here : null} onClose={() => setListing(false)} />}
    </>
  )
}

/** "Browser and phone: devices": this browser first with "Turn off here", the rest with "Remove". */
function PushDevices({ channel, devices, here, onClose }: {
  channel: NotifyChannel
  devices: readonly PushDeviceView[]
  here: ThisBrowser | null
  onClose: () => void
}) {
  const text = pushTexts()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const remove = useCommand()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  const mine = here === null ? undefined : devices.find((each) => each.id === here.device)
  const others = devices.filter((each) => each !== mine)
  const failure = here?.failure ?? (remove.failure === null ? null : say(remove.failure))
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
            {text.devicesTitle(channel.name)}
          </h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body">
          {(mine !== undefined || others.length > 0) && (
            <ul className="notify-push__list">
              {mine !== undefined && here !== null && (
                <DeviceRow name={<strong>{here.app ? text.thisApp : text.thisBrowser}</strong>} line={deviceLine(mine)}>
                  <button type="button" className="button button--small" disabled={here.busy} onClick={() => void here.disable()}>
                    {text.turnOff}
                  </button>
                </DeviceRow>
              )}
              {others.map((device) => (
                <DeviceRow key={device.id} name={device.system || text.device} line={deviceLine(device)}>
                  <button type="button" className="button button--small" disabled={remove.sending} onClick={() => void remove.send('notify/push/remove', { device: device.id })}>
                    {text.remove}
                  </button>
                </DeviceRow>
              ))}
            </ul>
          )}
          <p className="notify-push__foot">{text.addDevice}</p>
        </div>
        {failure !== null && (
          <p role="alert" className="notice notice--error add-package__failure">
            {failure}
          </p>
        )}
      </div>
    </dialog>
  )
}

function DeviceRow({ name, line, children }: { name: ReactNode; line: string; children: ReactNode }) {
  return (
    <li className="notify-push__row">
      <span className="notify-push__who">
        <span className="notify-push__name">{name}</span>
        <span className="notify-push__line">{line}</span>
      </span>
      {children}
    </li>
  )
}

/** "New channel" → "Browser and phone": the service makes the channel, and this browser is turned on when it can be. */
function CreatePush({ onClose }: { onClose: () => void }) {
  const text = pushTexts()
  const here = useThisBrowser()
  const able = here.support === 'ok'
  return (
    <>
      <div className="add-package__body">
        <p className="notify-push__foot">{text.create}</p>
        {here.support !== 'ok' && <p className="notice notice--warn">{text.reasonTip[here.support]}</p>}
      </div>
      {here.failure !== null && (
        <p role="alert" className="notice notice--error add-package__failure">
          {here.failure}
        </p>
      )}
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button" disabled={here.busy} onClick={onClose}>
          {t.common.cancel}
        </button>
        <button
          type="button"
          className="button button--primary"
          disabled={here.busy}
          onClick={() => void (able ? here.enable(null) : here.create()).then((done) => done && onClose())}
        >
          {!able ? text.createOnly : here.app ? text.createHereApp : text.createHere}
        </button>
      </footer>
    </>
  )
}

export const WEB_PUSH_VIEW: ChannelKindView = {
  kind: 'webpush',
  icon: <DevicesIcon />,
  title: () => pushTexts().title,
  hint: () => pushTexts().hint,
  single: true,
  Create: CreatePush,
  Card: PushCard,
}
