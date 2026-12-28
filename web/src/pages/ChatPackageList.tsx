import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { ChatCard } from '../../../src/chats/model.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { SessionView } from '../../../src/state.js'
import { formatTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useSharedNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { RefreshIcon } from '../ui/icons.js'
import { BrowserPreviewTag } from './browserOffer.js'
import { chatSwitches, heldOrder, inOrder, ownCount, toggled, type ChatSwitchRow, type OwnPackages } from './chatPackages.js'
import { packagesPrice } from './coldReply.js'
import { Switch } from './settingsParts.js'
import './chatPackageList.css'

/** The chat whose packages stand under the "+" of its field. */
export interface PackagesOwner {
  chat: ChatCard
  session: SessionView | undefined
  onChanged: () => void
}

export interface ChatPackages {
  rows: ChatSwitchRow[]
  /** The chat has a choice of its own to drop. */
  chosen: boolean
  /** The tokens the next message rereads because of the change; `null` — it costs nothing. */
  price: number | null
  failure: Notice | null
  /** The packages whose servers did not connect in the chat's session. */
  failed: ReadonlySet<string>
  /** The package whose change is on its way. */
  busy: string | null
  toggle: (row: ChatSwitchRow) => void
  reset: () => void
}

const KEY = 'packages'
const NONE: OwnPackages = {}

const sameChoice = (a: OwnPackages, b: OwnPackages) => ownCount(a) === ownCount(b) && Object.entries(a).every(([name, on]) => b[name] === on)

/** The switches of an open chat's packages (BTN-2320): each press sends the chat's whole choice, applied at once (`chats/packages`). */
export function useChatPackages({ chat, session, onChanged }: PackagesOwner): ChatPackages {
  const { state } = useLive()
  const { send, failure } = useCommand()
  const now = useSharedNow()
  const [pressed, setPressed] = useState<string | null>(null)
  const saved = chat.packages ?? NONE
  const choice = useOptimistic<OwnPackages>(
    { [KEY]: saved },
    async (_, packages) => {
      const ok = await send('chats/packages', { id: chat.id, packages })
      if (ok) onChanged()
      return ok
    },
    sameChoice,
  )
  const own = choice.shown(KEY, saved)
  return {
    rows: state?.packages === undefined ? [] : chatSwitches(state.packages, chat.project, own),
    chosen: ownCount(own) > 0,
    price: session === undefined ? null : packagesPrice(session, now),
    failure,
    failed: new Set(session?.packages?.failed),
    busy: choice.busy(KEY) ? pressed : null,
    toggle: (row) => {
      setPressed(row.name)
      choice.set(KEY, toggled(own, row))
    },
    reset: () => {
      setPressed(null)
      choice.set(KEY, NONE)
    },
  }
}

/** The height of a sheet down to the middle of the list's third row, px: the cut row says that more stands below. */
export function thirdRowCut(sheet: HTMLElement): number | null {
  const row = sheet.querySelectorAll<HTMLElement>('.chat-packages__rows > li')[2]
  return row === undefined ? null : sheet.clientTop + row.offsetTop + row.offsetHeight / 2
}

/** "Packages in this chat": the rows keep the order they had as the list opened. On a phone the sheet around it scrolls. */
export function ChatPackageList({ packages, className, ref }: { packages: ChatPackages; className?: string; ref?: Ref<HTMLElement> }) {
  const text = t.session.chat.attachMenu
  const [order] = useState(() => heldOrder(packages.rows))
  const list = useRef<HTMLUListElement>(null)
  const held = useRef<number | null>(null)
  // The price line comes over rows a finger is on: the sheet scrolls by its height, or grows by it where it is cut
  // (`halfPlace`), so they stay under it.
  useLayoutEffect(() => {
    const sheet = list.current?.closest('.bottom-sheet')
    // The first look comes before the sheet is shown, with no layout yet.
    if (sheet == null || list.current === null || list.current.offsetParent === null) return
    const at = list.current.offsetTop
    if (held.current !== null && at !== held.current) sheet.scrollTop += at - held.current
    held.current = at
  })
  return (
    <section ref={ref} className={className === undefined ? 'chat-packages' : `chat-packages ${className}`} aria-label={text.inChat}>
      <header className="chat-packages__head">
        <span>{text.inChat}</span>
        {packages.chosen && (
          <button type="button" className="chat-packages__reset" onClick={packages.reset}>
            {text.asProject}
          </button>
        )}
      </header>
      {packages.price !== null && (
        <p className="chat-packages__price" role="status">
          <RefreshIcon />
          {text.rereads(formatTokens(packages.price))}
        </p>
      )}
      {packages.failure !== null && (
        <p className="notice notice--error chat-packages__failure" role="alert">
          {say(packages.failure)}
        </p>
      )}
      <ul ref={list} className="chat-packages__rows">
        {inOrder(packages.rows, order).map((row) => (
          <li key={row.name}>
            <PackageSwitch row={row} busy={packages.busy === row.name} failed={row.enabled && packages.failed.has(row.name)} onToggle={() => packages.toggle(row)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function PackageSwitch({ row, busy, failed, onToggle }: { row: ChatSwitchRow; busy: boolean; failed: boolean; onToggle: () => void }) {
  const text = t.session.chat.attachMenu
  const own = row.enabled !== row.above.enabled
  const name = (
    <span className="chat-packages__name">
      <span className="chat-packages__title">
        <span className="chat-packages__label">{row.label}</span>
        {row.origin !== null && <span className="chat-packages__origin">{row.origin}</span>}
        <BrowserPreviewTag name={row.name} />
      </span>
      {(own || failed) && (
        <span className="chat-packages__state">
          {own && <span className="chat-packages__own">{row.enabled ? text.onlyHere : text.offHere}</span>}
          {failed && <span className="chat-packages__failed">{text.failed}</span>}
        </span>
      )}
    </span>
  )
  if (row.builtIn) {
    return (
      <div className="chat-packages__row">
        {name}
        <span className="chat-packages__always">{text.alwaysOn}</span>
      </div>
    )
  }
  return (
    <label className="chat-packages__row chat-packages__row--switch">
      {name}
      <Switch checked={row.enabled} busy={busy} label={row.origin === null ? row.label : `${row.label}, ${row.origin}`} onChange={onToggle} />
    </label>
  )
}
