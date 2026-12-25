import { useContext, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { agentTabs } from '../desktop/agentTabs.js'
import { say, t } from '../i18n/index.js'
import { isCoarsePointer, useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useLive } from '../live/context.js'
import { Card } from '../ui/blocks.js'
import { FoldPresence } from '../ui/Fold.js'
import { DownloadIcon, FileIcon, FileUpIcon, PhotoIcon, StartIcon } from '../ui/icons.js'
import { pageOf } from '../ui/pageOf.js'
import { Pager } from '../ui/Pager.js'
import { browserPackage, engineDetail, useBrowserSwitch } from './browserOffer.js'
import { focusMedia } from './chatMedia.js'
import { AttachSheet, FileInput, FILES } from './ComposerFiles.js'
import { useDownload } from './Download.js'
import { fileKind, useChatFiles, type ChatFile } from './feedFiles.js'
import { newTab, tabWays, useTabHost, type TabHostState } from './liveTabs.js'
import { openedTab } from './openedFiles.js'
import { HelpTip } from './settingsParts.js'
import { PanelStartContext, startFiles, type PanelStartState, type StartFile } from './startFiles.js'
import { tabViews, type ChatPanelState } from './useChatPanel.js'
import './share.css'
import './media.css'
import './panelStart.css'

/** Files on one page: with the site's card they fit a laptop's screen (BTN-2510). */
const FILES_PAGE = 10

/** After a press that brought the start screen the address takes the focus; not under a finger, whose keyboard would cover the files. */
export function focusStart(within: Element | null): void {
  if (isCoarsePointer()) return
  requestAnimationFrame(() => within?.querySelector<HTMLElement>('.panel-start__address input')?.focus({ preventScroll: true }))
}

/** What the side panel offers to open, with no tab on view: a site by its address, and files (BTN-2382). */
export function PanelStart({ panel }: { panel: ChatPanelState }) {
  const start = useContext(PanelStartContext)
  const host = useTabHost()
  return (
    <div className="panel-start">
      <div className="panel-start__column">
        {host !== null && tabViews.page !== undefined && <Site panel={panel} host={host} {...(start?.packages !== undefined && { packages: start.packages })} />}
        {start !== null && <Files panel={panel} start={start} />}
      </div>
    </div>
  )
}

/** The address, or what is missing for one: a session, the browser's package, the browser on the session's machine. */
function Site({ panel, host, packages }: { panel: ChatPanelState; host: TabHostState; packages?: Record<string, boolean> }) {
  const { state } = useLive()
  const text = t.session.chat.beside.start
  const { session, project, onHub } = host
  const inApp = project !== undefined && agentTabs() !== null
  const found = browserPackage(state?.packages, project)
  const off = found !== null && !found.enabled && packages?.[found.name] !== true
  // The state tells of the hub's own machine; what another one lacks its tab says itself.
  const problem = found === null || off || !onHub ? undefined : state?.packages?.projects[project!]?.cells[found.name]?.problems.find((each) => each.kind === 'browser')
  return (
    <Card title={text.site}>
      {session === '' ? (
        <p className="panel-start__state">{text.noSession}</p>
      ) : inApp || (!off && problem === undefined) ? (
        <Address panel={panel} host={host} />
      ) : off ? (
        <Offer project={project!} name={found.name} />
      ) : (
        <Engine session={session} why={problem!.notice} />
      )}
    </Card>
  )
}

/** Nothing asks for the browser before the address is given. */
function Address({ panel, host }: { panel: ChatPanelState; host: TabHostState }) {
  const words = t.session.chat.live
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const wanted = url.trim()
    if (wanted === '' || busy) return
    setBusy(true)
    const tab = await newTab(host, panel.tabs, words.untitled, wanted)
    setBusy(false)
    if (panel.isOf(host.chat)) panel.open(tab)
  }
  return (
    <form className="panel-start__address" onSubmit={(event) => void submit(event)}>
      <input
        type="text"
        inputMode="url"
        enterKeyHint="go"
        aria-label={words.address}
        placeholder={words.addressEmpty}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={4_000}
        value={url}
        readOnly={busy}
        onChange={(event) => setUrl(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          // It leaves the field alone, not the chat.
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.blur()
        }}
      />
      <button type="submit" className="button button--primary" disabled={busy || url.trim() === ''} aria-busy={busy || undefined}>
        {t.session.chat.beside.start.go}
      </button>
    </form>
  )
}

function Offer({ project, name }: { project: string; name: string }) {
  const { button, failure } = useBrowserSwitch(project, 'offer')
  return (
    <>
      <p className="panel-start__state">
        {t.session.chat.beside.start.noBrowser} {t.session.browserOffer.download}
      </p>
      <Failure of={failure} />
      <div>{button(name)}</div>
    </>
  )
}

/** The package is on, and its machine has no browser that starts; once it has one the address comes in its place. */
function Engine({ session, why }: { session: string; why: Notice }) {
  const words = t.session.chat.live
  const [asked, setAsked] = useState(false)
  const [failure, setFailure] = useState<Notice | null>(null)
  const coming = asked || why.code === 'browser.installing'
  const detail = engineDetail(why)
  const install = async () => {
    setAsked(true)
    setFailure(null)
    try {
      await tabWays.install(session)
    } catch (error) {
      setFailure(noticeOf(error))
    }
    setAsked(false)
  }
  return (
    <>
      <p className="panel-start__state">{words.noEngine}</p>
      {detail !== undefined && <p className="panel-start__state">{detail}</p>}
      <Failure of={failure} />
      <div>
        <button type="button" className="button button--small" disabled={coming} aria-busy={coming || undefined} onClick={() => void install()}>
          {coming ? words.installing : words.install}
        </button>
      </div>
    </>
  )
}

const Failure = ({ of }: { of: Notice | null }) => (
  <FoldPresence>
    {of !== null && (
      <p role="alert" className="notice notice--error">
        {say(of)}
      </p>
    )}
  </FoldPresence>
)

/** The files of the chat, and one of the person's own: it opens beside the chat and goes into the message field. */
function Files({ panel, start }: { panel: ChatPanelState; start: PanelStartState }) {
  const text = t.session.chat.beside.start
  const files = useMemo(() => startFiles(start), [start])
  const [page, setPage] = useState(0)
  const shown = pageOf(files, page, FILES_PAGE)
  const paged = shown.pages > 1
  const root = useRef<HTMLDivElement>(null)
  /** Of the last files picked: those not read and those the page cannot show. */
  const [left, setLeft] = useState<{ unread: string[]; unshown: string[] } | null>(null)
  const { chat } = panel
  const pick = async (picked: File[]) => {
    setLeft(null)
    const frame = root.current?.closest<HTMLElement>('.transcript__frame') ?? null
    const { added, unread } = await start.attach(picked)
    if (!panel.isOf(chat)) return
    const tabs = added.map((file) => ({ file, tab: openedTab(file) }))
    setLeft({ unread, unshown: tabs.flatMap(({ file, tab }) => (tab === null ? [file.name] : [])) })
    const shown = tabs.flatMap(({ tab }) => (tab === null ? [] : [tab]))
    for (const tab of shown) panel.open(tab)
    if (shown.at(-1)?.kind === 'media') focusMedia(frame)
  }
  return (
    <Card title={text.files} beside={<HelpTip text={text.filesHelp} />} actions={<Pick onPick={(picked) => void pick(picked)} />}>
      <FoldPresence>
        {left !== null && left.unread.length + left.unshown.length > 0 && (
          <div className="notice panel-start__left" role="status">
            {left.unread.length > 0 && <p>{text.unread(left.unread)}</p>}
            {left.unshown.length > 0 && <p>{text.unshown(left.unshown)}</p>}
          </div>
        )}
      </FoldPresence>
      <div ref={root}>
        {files.length === 0 ? (
          <p className="panel-start__state">{text.empty}</p>
        ) : (
          <ul className={`panel-start__files${paged ? ' panel-start__files--paged' : ''}`} style={{ '--rows': FILES_PAGE } as CSSProperties}>
            {shown.items.map((file) => (
              <li key={file.key}>{file.kind === 'file' ? <ChatFileRow file={file.file} /> : <MediaRow file={file} onOpen={() => panel.open(file.tab)} />}</li>
            ))}
          </ul>
        )}
      </div>
      {paged && <Pager touch label={text.files} text={t.pager.range(shown.from, shown.to, files.length)} page={shown.page} last={shown.page === shown.pages - 1} onPage={setPage} />}
    </Card>
  )
}

/** With a mouse the file picker at once, under a finger the sheet of the message field's "+". */
function Pick({ onPick }: { onPick: (files: File[]) => void }) {
  const text = t.session.chat.beside.start
  const coarse = useCoarsePointer()
  const input = useRef<HTMLInputElement>(null)
  const [sheet, setSheet] = useState(false)
  const label = coarse ? text.fromDevice : text.fromComputer
  return (
    <>
      <button type="button" className="button button--small" aria-haspopup={coarse ? 'dialog' : undefined} onClick={() => (coarse ? setSheet(true) : input.current?.click())}>
        <FileUpIcon />
        {label}
      </button>
      {!coarse && (
        <span hidden>
          <FileInput ref={input} source={FILES} label={label} onFiles={onPick} />
        </span>
      )}
      {sheet && <AttachSheet title={label} onClose={() => setSheet(false)} onPick={onPick} />}
    </>
  )
}

const Face = ({ icon, name, children }: { icon: ReactNode; name: string; children?: ReactNode }) => (
  <>
    {icon}
    <span className="panel-start__name">{name}</span>
    {children}
  </>
)

function MediaRow({ file, onOpen }: { file: StartFile; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="panel-start__file"
      title={file.name}
      onClick={(event) => {
        const frame = event.currentTarget.closest<HTMLElement>('.transcript__frame')
        onOpen()
        focusMedia(frame)
      }}
    >
      <Face icon={file.kind === 'video' ? <StartIcon /> : <PhotoIcon />} name={file.name} />
    </button>
  )
}

function ChatFileRow({ file }: { file: ChatFile }) {
  const chat = useChatFiles()
  const [opening, setOpening] = useState(false)
  if (fileKind(file.name) === 'other' || chat === null) return <DownloadRow file={file} />
  const open = async () => {
    setOpening(true)
    await chat.open(file)
    setOpening(false)
  }
  return (
    <button type="button" className="panel-start__file" title={file.path} disabled={opening} aria-busy={opening || undefined} onClick={() => void open()}>
      <Face icon={<FileIcon />} name={file.name} />
    </button>
  )
}

/** The page cannot show it: a press downloads it, as its tile in the feed does. */
function DownloadRow({ file: { name, url, path } }: { file: ChatFile }) {
  const { press, already } = useDownload(name, url)
  return (
    <a className="panel-start__file" href={url} download={name} title={path} aria-label={t.session.chat.share.download(name)} onClick={press}>
      <Face icon={<FileIcon />} name={name}>
        {already}
        <DownloadIcon />
      </Face>
    </a>
  )
}
