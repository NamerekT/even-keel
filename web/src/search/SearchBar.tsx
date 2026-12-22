import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useMatch, useNavigate } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { formatCombo } from '../hotkeys/combo.js'
import { useHotkey, useHotkeyLayout } from '../hotkeys/useHotkeys.js'
import { language, say, t } from '../i18n/index.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { cardAddress } from '../pages/OpenCard.js'
import { projectLabel, projectOfPath, projectPath } from '../state.js'
import { ChatIcon, ClockIcon, CloseIcon, GridIcon, ProjectsIcon, SearchIcon, ServerIcon, SlidersIcon, StackIcon, TextIcon } from '../ui/icons.js'
import { grouped, markOf, needlesOf, ranked, type Hit, type Kind } from './match.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { FIRST, pickedIndex, stepped } from './picked.js'
import { readRecent, usePageChats, withRecent, writeFound, writeRecent } from './pageStore.js'
import { startAtTop } from './jump.js'
import { describable, withRemote, type RemoteAnswer } from './remote.js'
import { useDescriptionsSwitch, useKeptFound, useRemoteTasks } from './useRemote.js'
import { activeIds, changedIds, idleGroups, launchedIds } from './idle.js'
import { hitsOf, inScope, scopeOf, SOURCES, type Scope } from './sources.js'
import { useSettingLanding } from './useSettingLanding.js'
import './searchBar.css'

const OPEN_EVENT = 'even-keel:search'
/** `--motion-fast`, the leave's animation. */
const LEAVE_MS = 150
/** Rows of a group under "All" before its "N more". */
const GROUP_CAP = 6

/** Opens the bar from anywhere: the header's button. */
export function openSearch(): void {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

type Tab = 'all' | 'task' | 'chat' | 'setting' | 'project'
const TABS: readonly Tab[] = ['all', 'task', 'chat', 'setting', 'project']
const tabOf = (kind: Kind): Tab | null => (TABS as readonly string[]).includes(kind) ? (kind as Tab) : null

/** `dev:fake`'s `?search=<query>`: the bar open from the start with that query (BTN-2084). */
function fakeQuery(): string | null {
  if (import.meta.env.MODE !== 'fake') return null
  return new URLSearchParams(window.location.search).get('search')
}

/** The floating search bar over the whole page (BTN-2084): `Mod+.` or the header's button opens it, a pick or Esc closes it. */
export function SearchBar({ state }: { state: EvenKeelState }) {
  const [phase, setPhase] = useState<'shut' | 'open' | 'leaving'>(() => (fakeQuery() === null ? 'shut' : 'open'))
  useSettingLanding(state)
  useHotkey('search', () => setPhase((now) => (now === 'open' ? 'leaving' : 'open')))
  useEffect(() => {
    const open = () => setPhase('open')
    window.addEventListener(OPEN_EVENT, open)
    return () => window.removeEventListener(OPEN_EVENT, open)
  }, [])
  useEffect(() => {
    if (phase !== 'leaving') return
    const timer = window.setTimeout(() => setPhase('shut'), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [phase])
  if (phase === 'shut') return null
  return createPortal(<Bar state={state} leaving={phase === 'leaving'} onClose={() => setPhase((now) => (now === 'shut' ? now : 'leaving'))} />, document.body)
}

function Bar({ state, leaving, onClose }: { state: EvenKeelState; leaving: boolean; onClose: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const chats = usePageChats()
  const param = useMatch('/p/:id')?.params.id
  const current = param === undefined ? undefined : projectOfPath(state, param).project
  const settings = SOURCES.some((source) => source.kinds.includes('setting'))
  const tabs = TABS.filter((tab) => tab !== 'setting' || settings)
  const [scope, setScope] = useState<Scope>(() => scopeOf(state, current, location.pathname, settings))
  const [tab, setTab] = useState<Tab>(() => (scope?.kind === 'settings' ? 'setting' : 'all'))
  const [query, setQuery] = useState(() => fakeQuery() ?? '')
  const [choice, setChoice] = useState(FIRST)
  const [recent, setRecent] = useState(readRecent)
  const input = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const { mac } = useHotkeyLayout()

  // A modal <dialog>: the page under it is inert, and its panels leave Escape to the dialog (BTN-2027).
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal?.()
    input.current?.focus()
  }, [])

  const [descriptions, setDescriptions] = useDescriptionsSwitch()
  // The switch stands only where tasks are searched and a tracker of the scope can match descriptions (BTN-2096).
  const describes = scope?.kind !== 'settings' && (tab === 'all' || tab === 'task') && describable(state, scope?.kind === 'project' ? scope.project : null)
  const remote = useRemoteTasks(query, scope, tab, descriptions && describes)
  const kept = useKeptFound(recent)
  const machine = useMachineFilter().selected?.id
  const page = useMemo(() => hitsOf({ state, chats, current, ...(machine !== undefined && { machine }) }), [state, chats, current, machine, language])
  // A task found by its description matches whatever the query: while the next answer is awaited, the last one's are stale.
  const remoteTasks = useMemo(() => (remote.waiting ? remote.tasks.filter((task) => task.snippet === undefined) : remote.tasks), [remote])
  const all = useMemo(() => withRemote(page, remoteTasks), [page, remoteTasks])
  const needles = needlesOf(query)
  const shown = (hit: Hit) => inScope(hit, scope) && (tab === 'all' || hit.kind === tab)
  const empty = needles.length === 0
  const idle = useMemo(() => {
    if (!empty) return []
    const lists = { active: activeIds(state, chats), changed: changedIds(state), launched: launchedIds(state) }
    return idleGroups({ hits: [...all, ...kept], recent, ...lists, shown, wide: tab === 'all', projects: scope === null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty, all, kept, state, chats, scope, tab, recent])
  const found = useMemo(() => {
    if (empty) return []
    return ranked(all.filter(shown), needles, scope?.kind === 'project' ? scope.project : (current ?? null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, scope, tab, current])
  // The trackers' line in the tasks group: "Searching…" while a query waits, then why a tracker did not answer.
  const tracker = !empty && (remote.waiting || remote.notices.length > 0)
  const groups = empty ? [] : grouped(found, tab === 'all' ? GROUP_CAP : Number.POSITIVE_INFINITY, (kind) => tabOf(kind) !== null)
  const rows = empty ? idle.flatMap((group) => group.hits) : groups.flatMap((group) => group.hits)

  const asked = JSON.stringify([query, tab, scope])
  const picked = pickedIndex(rows, choice, asked)
  useEffect(() => {
    list.current?.querySelector('[data-picked="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [picked])
  useLayoutEffect(() => {
    if (list.current !== null) list.current.scrollTop = 0
  }, [asked])
  useHeightGlide(frame, `${asked} ${remote.waiting} ${rows.length}`)

  const remember = (hit: Hit) => {
    const next = withRecent(recent, hit.id)
    setRecent(next)
    writeRecent(next)
    const { snippet: _snippet, ...kept } = hit
    writeFound(page.some((each) => each.id === hit.id) || hit.kind !== 'task' ? null : kept, next)
  }
  const pick = (hit: Hit) => {
    remember(hit)
    onClose()
    const open = hit.open
    if (open.kind === 'card') cardAddress(location, navigate).open(open.task)
    else if (open.kind === 'chat' && location.pathname === projectPath(open.project)) navigate({ search: location.search, hash: open.chat })
    else if (open.kind === 'chat') navigate(hit.href)
    else {
      // A page or a panel starts at its top (BTN-2087); a setting's address then lands on its field (`useSettingLanding`).
      navigate(hit.href)
      startAtTop()
    }
  }
  const pickInNewTab = (hit: Hit) => {
    remember(hit)
    window.open(hit.href, '_blank', 'noopener')
  }
  const unscope = () => {
    setScope(null)
    setTab('all')
    input.current?.focus()
  }

  const keys = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setChoice(stepped(rows, picked, 1, asked))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setChoice(stepped(rows, picked, -1, asked))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const hit = rows[picked]
      if (hit === undefined) return
      if (event.ctrlKey || event.metaKey) pickInNewTab(hit)
      else pick(hit)
    } else if (event.key === 'Tab' && scope?.kind !== 'settings') {
      event.preventDefault()
      const step = event.shiftKey ? -1 : 1
      setTab((now) => tabs[(tabs.indexOf(now) + step + tabs.length) % tabs.length]!)
    } else if (event.key === 'Backspace' && query === '' && scope !== null) {
      event.preventDefault()
      unscope()
    }
  }

  const several = state.projects.length > 1
  let index = -1
  const row = (hit: Hit) => {
    index += 1
    const at = index
    const projectKey = hit.project === null ? undefined : state.projectKeys[hit.project]
    const keyNamesIt = projectKey !== undefined && hit.key?.startsWith(`${projectKey}-`) === true
    const place = scope === null && several && hit.project !== null && hit.kind !== 'project' && !keyNamesIt ? (projectKey ?? projectLabel(state, hit.project)) : null
    return (
      <SearchRow
        key={hit.id}
        hit={hit}
        needles={needles}
        place={place}
        picked={at === picked}
        onPoint={() => setChoice({ asked, id: hit.id, at })}
        onPick={() => pick(hit)}
        onAside={() => remember(hit)}
      />
    )
  }
  const scopeText = scope === null ? null : scope.kind === 'settings' ? t.search.scopeSettings : (state.projectKeys[scope.project] ?? projectLabel(state, scope.project))
  const hints: [string, string][] = [
    ['↑↓', t.search.hints.pick],
    ['Enter', t.search.hints.open],
    [formatCombo('Mod+Enter', mac), t.search.hints.newTab],
    ['Tab', t.search.hints.kind],
    ['Esc', t.search.hints.close],
  ]

  return (
    <dialog
      ref={dialog}
      className={leaving ? 'search search--leaving' : 'search'}
      aria-label={t.search.button}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="search__bar" ref={frame} onKeyDown={keys}>
        <div className="search__field">
          <span className="search__glass" aria-hidden="true">
            <SearchIcon />
          </span>
          {scopeText !== null && (
            <span className="search__scope">
              {scopeText}
              <button type="button" className="search__scope-off" aria-label={t.search.scopeOff} title={t.search.scopeOff} onClick={unscope}>
                <CloseIcon />
              </button>
            </span>
          )}
          <input
            ref={input}
            className="search__input"
            value={query}
            placeholder={t.search.placeholder}
            aria-label={t.search.button}
            onChange={(event) => setQuery(event.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          {describes && (
            <button
              type="button"
              className="search__switch"
              aria-pressed={descriptions}
              aria-label={t.search.descriptions}
              title={t.search.descriptions}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setDescriptions(!descriptions)}
            >
              <TextIcon />
            </button>
          )}
          <kbd className="search__esc">Esc</kbd>
        </div>
        {scope?.kind !== 'settings' && (
          <div className="search__tabs" role="tablist">
            {tabs.map((each) => (
              <button
                key={each}
                type="button"
                role="tab"
                aria-selected={tab === each}
                className={tab === each ? 'search__tab search__tab--on' : 'search__tab'}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setTab(each)}
              >
                {t.search.tabs[each]}
              </button>
            ))}
          </div>
        )}
        <div className="search__list" ref={list}>
          {idle.map((group) => (
            <div key={group.kind}>
              <div className="search__group">
                {group.kind === 'recent' && <ClockIcon />}
                {group.kind === 'recent' ? t.search.recent : t.search.idle[group.kind]}
                {group.kind === 'recent' && (
                  <button
                    type="button"
                    className="search__clear"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setRecent([])
                      writeRecent([])
                      writeFound(null, [])
                    }}
                  >
                    {t.search.clear}
                  </button>
                )}
              </div>
              {group.hits.map(row)}
            </div>
          ))}
          {tracker && !groups.some((group) => group.kind === 'task') && (
            <div>
              <div className="search__group">{t.search.groups.task}</div>
              <TrackerLine remote={remote} />
            </div>
          )}
          {groups.map((group) => (
            <div key={group.kind}>
              <div className="search__group">{t.search.groups[group.kind]}</div>
              {group.hits.map(row)}
              {group.kind === 'task' && tracker && <TrackerLine remote={remote} />}
              {group.more > 0 && tabOf(group.kind) !== null && (
                <button type="button" className="search__more" onMouseDown={(event) => event.preventDefault()} onClick={() => setTab(tabOf(group.kind)!)}>
                  {t.search.more(group.more)}
                </button>
              )}
            </div>
          ))}
          {!empty && found.length === 0 && !remote.waiting && (
            <div className="search__empty">
              {t.search.nothing}
              {scope !== null && (
                <button type="button" className="button button--small" onMouseDown={(event) => event.preventDefault()} onClick={unscope}>
                  {t.search.wide}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="search__foot">
          {hints.map(([key, what]) => (
            <span key={what}>
              <kbd>{key}</kbd> {what}
            </span>
          ))}
        </div>
      </div>
    </dialog>
  )
}

interface RowProps {
  hit: Hit
  needles: readonly string[]
  /** The project's key beside a hit found everywhere, when the page has several projects. */
  place: string | null
  picked: boolean
  onPoint: () => void
  onPick: () => void
  /** Opened elsewhere by the browser itself: a new tab or window. */
  onAside: () => void
}

/** A result: a link to its own address, so Ctrl+click and the middle button open it in a new tab. */
function SearchRow({ hit, needles, place, picked, onPoint, onPick, onAside }: RowProps) {
  const click = (event: ReactMouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return onAside()
    event.preventDefault()
    onPick()
  }
  const classes = ['search__row', ...(hit.closed === true ? ['search__row--closed'] : []), ...(hit.snippet !== undefined ? ['search__row--snippet'] : [])]
  return (
    <a
      href={hit.href}
      className={classes.join(' ')}
      data-picked={picked}
      tabIndex={-1}
      onMouseMove={picked ? undefined : onPoint}
      onMouseDown={(event) => event.preventDefault()}
      onClick={click}
      onAuxClick={(event) => event.button === 1 && onAside()}
    >
      <span className="search__kind" aria-hidden="true">
        {kindIcon(hit.kind)}
      </span>
      {hit.key !== undefined && <span className="search__key">{marked(hit.key, needles)}</span>}
      {hit.title !== '' && <span className="search__title">{hit.keyOnly === true ? hit.title : marked(hit.title, needles)}</span>}
      {hit.snippet !== undefined && <Snippet snippet={hit.snippet} needles={needles} />}
      {(place !== null || (hit.facts?.length ?? 0) > 0) && (
        <span className="search__facts">
          {place !== null && <span className="search__place">{place}</span>}
          {hit.facts?.map((fact) => (
            <span key={fact} className="search__fact">
              {fact}
            </span>
          ))}
        </span>
      )}
    </a>
  )
}

/**
 * The piece of a description a tracker matched (BTN-2096), marked like the title; "in description" before it where it
 * does not hold the query (the tracker matched words) and alone where the tracker gives no text.
 */
function Snippet({ snippet, needles }: { snippet: string | null; needles: readonly string[] }) {
  const holds = snippet !== null && markOf(snippet, needles) !== null
  return (
    <span className="search__snippet">
      {!holds && <span className="search__where">{t.search.inDescription}</span>}
      {snippet !== null && marked(snippet, needles)}
    </span>
  )
}

/** The trackers' line under the page's tasks: a spinner while the query waits, then why a tracker found nothing. */
function TrackerLine({ remote }: { remote: RemoteAnswer }) {
  if (remote.waiting) {
    return (
      <div className="search__wait" role="status">
        <span className="search__spinner" aria-hidden="true" />
        {t.search.searching}
      </div>
    )
  }
  return (
    <>
      {remote.notices.map((notice) => (
        <div key={JSON.stringify(notice)} className="search__notice" role="status">
          {say(notice)}
        </div>
      ))}
    </>
  )
}

function kindIcon(kind: Kind): ReactNode {
  switch (kind) {
    case 'task':
      return <StackIcon />
    case 'chat':
      return <ChatIcon />
    case 'setting':
      return <SlidersIcon />
    case 'project':
      return <ProjectsIcon />
    case 'machine':
      return <ServerIcon />
    default:
      return <GridIcon />
  }
}

function marked(text: string, needles: readonly string[]): ReactNode {
  const mark = markOf(text, needles)
  if (mark === null) return text
  return (
    <>
      {text.slice(0, mark.at)}
      <mark>{text.slice(mark.at, mark.at + mark.length)}</mark>
      {text.slice(mark.at + mark.length)}
    </>
  )
}

/** The header's button that opens the bar, on a phone too; the combination shows only where there is a keyboard. */
export function SearchButton() {
  const { current, mac } = useHotkeyLayout()
  const combo = formatCombo(current.search, mac)
  return (
    <button type="button" className="search-button" onClick={openSearch} title={`${t.search.button} (${combo})`} aria-label={t.search.button}>
      <SearchIcon />
      <kbd>{combo}</kbd>
    </button>
  )
}
