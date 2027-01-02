import { startTransition, useEffect, useRef, useState } from 'react'
import type { ChatCard, ChatPage } from '../../../src/chats/model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { formatAgoShort, formatFullTime, formatStamp } from '../format.js'
import { say, t } from '../i18n/index.js'
import { AgentIcon } from '../layout/accountParts.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import type { TaskMachine } from '../lanes.js'
import type { ChatAddress } from './chatAddress.js'
import { useAccountLabel } from '../ui/AccountTag.js'
import { EmptyState } from '../ui/blocks.js'
import { chunkOf } from '../ui/chunk.js'
import { ChatIcon, CloseIcon, PlusIcon, SearchIcon, SentIcon, ServerIcon } from '../ui/icons.js'
import { LazyWindow } from '../ui/LazyWindow.js'
import { PageSizePick, Pager } from '../ui/Pager.js'
import { PAGE_SIZES, setPageSize, usePageSize } from '../ui/pageSize.js'
import { useHeldHeight } from '../ui/useHeldHeight.js'
import { useSteady } from '../ui/useSteady.js'
import { EffortBars } from '../ui/RunLabelTag.js'
import { SEG_CLASS, type ChipLook } from './chipLook.js'
import { NewChatDialog } from './NewChatDialog.js'
import { modelTip, shortModel } from '../ui/modelLabel.js'
import { ChatContinueDialog } from './ChatContinueDialog.js'
import { ChatMenu } from './ChatMenu.js'
import { chatChip, chatsBadge, chatTone, contextPercent, contextWarns, lastLook, modelText, type ChatAction } from './projectChats.js'
import { GroupTabs } from './settingsParts.js'
import { useHeldOrder } from './heldOrder.js'
import { moveDraft } from './useChatDraft.js'
import { usePlaceGlide } from './usePlaceGlide.js'
import type { ProjectChatsView } from './useProjectChats.js'
import './chats.css'

const chatWindowChunk = chunkOf(async () => (await import('./ProjectChatWindow.js')).ProjectChatWindow)

const CHIP_CLASS: Record<ChipLook, string> = { tag: 'tag tag--chats', tab: 'side-tab side-tab--wide', seg: SEG_CLASS }
const SEARCH_MS = 300

/** The Chats tab: amber with the chats waiting for the user, else blue with the unread answers. */
export function ChatsChip({ chats, open, look = 'tag', onToggle }: { chats: ChatCard[] | null; open: boolean; look?: ChipLook; onToggle: () => void }) {
  const badge = chats === null ? null : chatsBadge(chats)
  const seg = look === 'seg'
  const tip = badge === null ? t.chats.tabTip : badge.tone === 'waiting' ? t.chats.waitingTip(badge.count) : t.chats.unreadTip(badge.count)
  return (
    <button type="button" className={CHIP_CLASS[look]} aria-expanded={open} aria-label={seg ? t.chats.tab : undefined} title={tip} onClick={onToggle}>
      <ChatIcon />
      {!seg && t.chats.tab}
      {badge !== null && <span className={`count-badge chats-badge--${badge.tone}`}>{badge.count}</span>}
    </button>
  )
}

type Section = 'active' | 'archive'

/** The Active tab's title: the word and the count as a badge. */
export function ActiveTab({ count }: { count: number }) {
  return (
    <>
      {t.chats.active}
      <span className="count-badge">{count}</span>
    </>
  )
}

interface Props {
  project: string
  chats: ProjectChatsView
  /** The open chat and the way to open another, both by the address (BTN-2056, BTN-2071). */
  address: ChatAddress
  onClose: () => void
}

/**
 * The project's chats (BTN-1231): the active ones as cards, the archive by pages, a new session from the corner. The open
 * chat's window is the address's (BTN-2071); going from chat to chat never changes the tab the user picked.
 */
export function ChatsPanel({ project, chats, address, onClose }: Props) {
  const [section, setSection] = useState<Section>('active')
  // The card of the chat last opened, until the list or the service tells it: an archived chat is in no list.
  const [known, setKnown] = useState<ChatCard | null>(null)
  const [creating, setCreating] = useState(false)
  const { command, query } = useLive()
  const linked = address.linked
  const open = (chat: ChatCard) => {
    setKnown(chat)
    if (chat.id !== linked) address.show(chat.id)
  }
  // The cards on their way out (BTN-1775): they slide and fade until the list read again drops them.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set())
  const [failure, setFailure] = useState<Notice | null>(null)
  const [continuing, setContinuing] = useState<ChatCard | null>(null)
  const act = (chat: ChatCard, action: ChatAction) => {
    if (action === 'continue') {
      setContinuing(chat)
      return
    }
    if (chat.id === linked) address.show(null, true)
    setFailure(null)
    setLeaving((now) => new Set(now).add(chat.id))
    command(action === 'archive' ? 'chats/hide' : 'chats/delete', { id: chat.id }).then(chats.refresh, (reason: unknown) => {
      setLeaving((now) => new Set([...now].filter((id) => id !== chat.id)))
      setFailure(noticeOf(reason))
    })
  }
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('dialog[open]') === null) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // The open chat follows the list: its state, its title and its session as they come.
  const listed = linked === null ? undefined : chats.chats?.find((chat) => chat.id === linked)
  const shown = linked === null ? null : (listed ?? (known?.id === linked ? known : null))
  // A chat the panel has no card of, archived or not listed yet, is read from the service; one it does not know leaves the list.
  const missing = linked !== null && shown === null
  useEffect(() => {
    if (!missing) return
    let alive = true
    query<ChatCard | null>('chats/chat', { id: linked }).then(
      (card) => {
        if (!alive) return
        if (card === null) address.show(null, true)
        else setKnown(card)
      },
      () => alive && address.show(null, true),
    )
    return () => {
      alive = false
    }
  }, [missing, linked])
  const active = chats.chats ?? []
  const groups = [
    { id: 'active' as const, title: <ActiveTab count={active.length} /> },
    { id: 'archive' as const, title: t.chats.archive },
  ]

  return (
    <aside className="panel chats" aria-label={t.chats.sections}>
      <header className="panel__head chats__head">
        <GroupTabs groups={groups} open={section} dirty={() => false} onOpen={setSection} label={t.chats.sections} />
        <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closePanel} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      {failure !== null && (
        <p className="notice notice--error" role="alert">
          {say(failure)}
        </p>
      )}
      {section === 'active' ? (
        <ActiveList project={project} chats={chats} leaving={leaving} onOpen={open} onAct={act} />
      ) : (
        <ArchiveList project={project} active={active} onOpen={open} />
      )}
      {section === 'active' && (
        <button
          type="button"
          className="button button--primary chats__new"
          onClick={() => {
            setCreating(true)
            // The chat's window comes right after the dialog: fetched while the person chooses, it takes the dialog's place at once.
            chatWindowChunk.load().catch(() => undefined)
          }}
        >
          <PlusIcon />
          {t.chats.newSession}
        </button>
      )}
      {creating && (
        <NewChatDialog
          project={project}
          choice={chats.choice}
          onClose={() => {
            setCreating(false)
            chats.refresh()
          }}
          onStarted={(chat) => {
            // The address changes in a transition of the router's own: together with it the dialog goes as the window opens.
            startTransition(() => {
              setCreating(false)
              setSection('active')
              open(chat)
            })
            chats.refresh()
          }}
        />
      )}
      {shown !== null && (
        <LazyWindow chunk={chatWindowChunk} size="window" label={t.common.reading} onClose={() => address.show(null)} onBack={address.back}>
          {(ProjectChatWindow) => (
            <ProjectChatWindow
              key={shown.id}
              chat={shown}
              choice={chats.choice}
              onOpen={(chat) => {
                open(chat)
                chats.refresh()
              }}
              onClose={() => {
                // The cross closes the chats' window whole, back to the list: it takes no step back through them.
                address.show(null)
                chats.refresh()
              }}
              onBack={() => {
                address.back()
                chats.refresh()
              }}
              onContinue={() => setContinuing(shown)}
              onChanged={chats.refresh}
              onAct={act}
            />
          )}
        </LazyWindow>
      )}
      {continuing !== null && (
        <ChatContinueDialog
          chat={continuing}
          onClose={() => setContinuing(null)}
          onContinued={(next) => {
            const old = continuing.id
            void moveDraft({ project: continuing.project, task: old }, { project: next.project, task: next.id })
            setContinuing(null)
            // An archived chat is forked (BTN-2072): it stays where it is, only its open window gives way to the fork.
            if (continuing.archivedAt === null) setLeaving((now) => new Set(now).add(old))
            if (linked === old) open(next)
            chats.refresh()
          }}
        />
      )}
    </aside>
  )
}

interface ActiveProps {
  project: string
  chats: ProjectChatsView
  leaving: ReadonlySet<string>
  onOpen: (chat: ChatCard) => void
  onAct: (chat: ChatCard, action: ChatAction) => void
}

function ActiveList({ chats, ...rest }: ActiveProps) {
  if (chats.chats === null) return chats.failed ? <p className="notice notice--error">{t.chats.failed}</p> : null
  if (chats.chats.length === 0) return <EmptyState className="chats__empty">{t.chats.empty}</EmptyState>
  return <ActiveCards chats={chats.chats} {...rest} />
}

/** The cards themselves: a new order glides (BTN-2271) and waits while the person is about to press one. */
function ActiveCards({ project, chats, leaving, onOpen, onAct }: Omit<ActiveProps, 'chats'> & { chats: ChatCard[] }) {
  const list = useRef<HTMLUListElement>(null)
  const cards = useHeldOrder(list, chats)
  usePlaceGlide(list, project, '.chat-card')
  const now = useNow(30_000)
  const narrow = useNarrow()
  const { state } = useLive()
  // The machine shows only when the project has a choice of them (BTN-1614), turned off ones too: one machine says nothing.
  const several = ((state?.projectMachines ?? state?.pools)?.[project]?.length ?? 0) > 1
  const machineOf = (chat: ChatCard): TaskMachine | null =>
    several && chat.machine !== undefined ? { id: chat.machine, name: state?.machineNames?.[chat.machine] ?? chat.machine, color: state?.machineColors?.[chat.machine] } : null
  return (
    <ul ref={list} className="chats__list chats__list--cards">
      {cards.map((chat) => (
        // The ⋯ stands beside the card's button, over its corner: a button holds no other button.
        <li key={chat.id} data-place={chat.id} className={itemClass(chat, leaving.has(chat.id))} inert={leaving.has(chat.id) || undefined}>
          <ChatCardButton chat={chat} machine={machineOf(chat)} now={now} narrow={narrow} onOpen={() => onOpen(chat)} />
          <ChatMenu chat={chat} className="chat-card__more" onAct={onAct} />
        </li>
      ))}
    </ul>
  )
}

/** A card's item: a cold one fades whole with its ⋯ (BTN-2069), a leaving one slides out. */
function itemClass(chat: ChatCard, leaving: boolean): string {
  return ['chats__item', chat.state === 'cold' ? 'chats__item--cold' : null, leaving ? 'chats__item--leaving' : null].filter((part) => part !== null).join(' ')
}

/** The model's tip: the model's full name and id, its effort; `null` — the default model with no effort. */
function modelTagTip(chat: ChatCard): string | null {
  const lines = [chat.model === null ? null : modelTip(chat.model, chat.modelTitle), chat.effort === null ? null : `${t.chats.dialog.effort}: ${chat.effort}`]
  const told = lines.filter((line) => line !== null)
  return told.length === 0 ? null : told.join('\n')
}

/**
 * A chat's card (BTN-2069): the title row, a quiet strip of who runs the session — machine, account, model — in the
 * list's shared columns (`.chats__list--cards`), the context ring under the time, and the last word on one line.
 */
function ChatCardButton({ chat, machine, now, narrow, onOpen }: { chat: ChatCard; machine: TaskMachine | null; now: Date; narrow: boolean; onOpen: () => void }) {
  const tone = chatTone(chat.state)
  const chip = chatChip(chat.state, chat.cutOff)
  const percent = contextPercent(chat.context)
  // A chat's account is its folder on its machine.
  const account = useAccountLabel(chat.account, chat.agent, chat.machine === undefined ? undefined : { account: chat.account, machine: chat.machine })
  // Narrow, the account has no column: its tip joins the machine's, or the model's without a machine.
  const accountTip = narrow && account !== null ? account.tip : null
  const withAccount = (tip: string | null) => [tip, accountTip].filter((line) => line !== null).join('\n') || undefined
  const segs = [machine === null ? null : 'machine', narrow || account === null ? null : 'account', 'model'].filter((seg) => seg !== null)
  const segClass = (seg: string) => `chat-card__seg chat-card__seg--${seg}${segs[0] === seg ? ' chat-card__seg--lead' : ''}`
  const time = chat.state === 'cold' ? `${t.chats.tones.idle}\n${formatFullTime(chat.lastAt)}` : formatFullTime(chat.lastAt)
  const look = lastLook(chat.last)
  return (
    <button type="button" className="chat-card" onClick={onOpen}>
      <span className={`chat-card__icon chats-tone--${tone}`} role="img" aria-label={t.chats.tones[tone]} title={t.chats.tones[tone]}>
        <AgentIcon agent={chat.agent} />
      </span>
      <span className="chat-card__title">
        <span className="chat-card__text">{chat.title ?? t.chats.untitled}</span>
        {chat.unread && <span className="chat-card__unread" role="img" aria-label={t.chats.unread} title={t.chats.unread} />}
        {/* In the title's cell, not the time's: the right column stays as narrow as a time, and the facts keep the room. */}
        {chip !== null && <span className={`chip chat-card__chip chat-card__chip--${chip}`}>{(narrow ? t.chats.chipsShort : t.chats.chips)[chip]}</span>}
      </span>
      <span className="chat-card__when">
        <time className="cap-text" dateTime={chat.lastAt} title={time}>{formatAgoShort(chat.lastAt, now)}</time>
      </span>
      <span className="chat-card__strip">
        {machine !== null && (
          <span className={segClass('machine')} title={withAccount(t.chats.machineTip(machine.name))}>
            <ServerIcon />
            <span className="chat-card__seg-text">{machine.name}</span>
          </span>
        )}
        {segs.includes('account') && account !== null && (
          <span className={segClass('account')} title={account.tip}>
            <span className="chat-card__seg-text">{account.name}</span>
          </span>
        )}
        <span className={segClass('model')} title={machine === null ? withAccount(modelTagTip(chat)) : (modelTagTip(chat) ?? undefined)}>
          <span className="chat-card__seg-text">{modelText(chat.model, t.chats.defaultModel, chat.modelTitle)}</span>
          <EffortBars effort={chat.effort} spaced={false} className="chat-card__effort" />
          {chat.model !== null && shortModel(chat.model).free && <span className="tag" title={t.session.modelFreeTip}>{t.session.modelFree}</span>}
        </span>
        {percent !== null && (
          <span className="chat-card__context" title={t.chats.contextTip}>
            <ContextDial percent={percent} />
            {percent}%
          </span>
        )}
      </span>
      <span className={`chat-card__last chat-card__last--${look}`}>
        {look === 'mine' && (
          <span className="chat-card__sent" role="img" aria-label={t.chats.mine} title={t.chats.mine}>
            <SentIcon />
          </span>
        )}
        <span className="chat-card__said">{chat.last === null ? t.chats.noMessages : chat.last.text}</span>
      </span>
    </button>
  )
}

const DIAL_RADIUS = 5.5
const DIAL_LENGTH = 2 * Math.PI * DIAL_RADIUS

/** The card's 14 px context ring: `--accent`, the warning colour from `contextWarns`. */
function ContextDial({ percent }: { percent: number }) {
  const filled = (DIAL_LENGTH * Math.min(100, percent)) / 100
  return (
    <svg className={contextWarns(percent) ? 'chat-card__ring chat-card__ring--warn' : 'chat-card__ring'} viewBox="0 0 14 14" aria-hidden="true">
      <circle className="chat-card__ring-track" cx="7" cy="7" r={DIAL_RADIUS} />
      <circle className="chat-card__ring-fill" cx="7" cy="7" r={DIAL_RADIUS} strokeDasharray={`${filled} ${DIAL_LENGTH}`} />
    </svg>
  )
}

/**
 * "→ <title>" of an archived chat that went on (BTN-2072): its newest continuation and, with several, a grey badge of
 * the rest; a chat continued before the server told its continuations names its `successor`.
 */
function ContinuedLine({ chat, titleOf }: { chat: ChatCard; titleOf: (id: string) => string | null }) {
  const next = chat.continued
  const rest = next === undefined ? 0 : next.count - 1
  return (
    <span className="chat-row__last chat-row__last--next">
      <span className="chat-row__next">→ {(next?.title ?? titleOf(next?.id ?? chat.successor!)) ?? t.chats.successor}</span>
      {rest > 0 && (
        <span className="count-badge" title={t.chats.moreContinued(rest)}>
          +{rest}
        </span>
      )}
    </span>
  )
}

function ArchiveList({ project, active, onOpen }: { project: string; active: ChatCard[]; onOpen: (chat: ChatCard) => void }) {
  const { read } = useLive()
  const now = useNow(60_000)
  const size = usePageSize()
  const [words, setWords] = useState('')
  const [asked, setAsked] = useState('')
  // The place of the first chat shown, not the page's number: another number of rows keeps that chat in sight.
  const [start, setStart] = useState(0)
  const [found, setFound] = useState<(ChatPage & { size: number }) | null>(null)
  const [failed, setFailed] = useState(false)
  const list = useHeldHeight<HTMLDivElement>()
  const steady = useSteady()
  const foot = useRef<HTMLDivElement>(null)
  const answered = useRef(size)
  const page = Math.floor(start / size)
  const total = found?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / size))
  const reader = useRef(read)
  reader.current = read

  useEffect(() => {
    const timer = setTimeout(() => {
      setAsked(words.trim())
      setStart(0)
    }, SEARCH_MS)
    return () => clearTimeout(timer)
  }, [words])

  useEffect(() => {
    let alive = true
    reader.current<ChatPage>('chats/archive', { project, words: asked, page, size }).then(
      (answer) => {
        if (!alive) return
        // Another number of rows moves the foot, whose field was just used.
        if (answered.current !== size) steady(foot.current)
        answered.current = size
        setFound({ ...answer, size })
        if (answer.page !== page) setStart(answer.page * size)
        setFailed(false)
      },
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [project, asked, page, size])

  const titleOf = (id: string) => [...active, ...(found?.chats ?? [])].find((chat) => chat.id === id)?.title ?? null
  return (
    <>
      <label className="chats__search">
        <SearchIcon />
        <input type="search" value={words} placeholder={t.chats.search} aria-label={t.chats.search} onChange={(event) => setWords(event.target.value)} />
      </label>
      {failed && <p className="notice notice--error">{t.chats.failed}</p>}
      {found !== null && found.chats.length === 0 && <p className="placeholder">{asked === '' ? t.chats.archiveEmpty : t.chats.nothing}</p>}
      {found !== null && found.chats.length > 0 && (
        // A new box for another number of rows: the height held for the old one would stay as an empty room.
        <div key={found.size} ref={list.ref} className={total > PAGE_SIZES[0] ? undefined : 'chats__whole'}>
          <ul className="chats__list chats__list--archive">
            {found.chats.map((chat) => (
              <li key={chat.id}>
                <button type="button" className="chat-row" onClick={() => onOpen(chat)}>
                  <span className="chat-row__icon">
                    <AgentIcon agent={chat.agent} />
                  </span>
                  <span className="chat-row__title">{chat.title ?? t.chats.untitled}</span>
                  <time className="chat-row__date" dateTime={chat.archivedAt ?? chat.lastAt}>
                    {formatStamp(chat.lastAt, now)}
                  </time>
                  {chat.continued !== undefined || chat.successor !== null ? (
                    <ContinuedLine chat={chat} titleOf={titleOf} />
                  ) : (
                    chat.last !== null && <span className="chat-row__last">{chat.last.text}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {total > PAGE_SIZES[0] && (
        <div ref={foot}>
          <Pager
            label={t.chats.archive}
            text={t.pager.range(page * size + 1, Math.min(total, (page + 1) * size), total)}
            page={page}
            last={page >= pages - 1}
            end={pages - 1}
            touch
            onPage={(next) => {
              list.hold()
              setStart(next * size)
            }}
          >
            <PageSizePick
              size={size}
              onPick={(next) => {
                setStart(page * size)
                setPageSize(next)
              }}
            />
          </Pager>
        </div>
      )}
    </>
  )
}
