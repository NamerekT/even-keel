import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import type { FileStart } from '../live/reads.js'
import { CheckIcon, CopyIcon, DownloadIcon } from '../ui/icons.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { Tipped } from '../ui/Tipped.js'
import { canCopy, useCopied } from '../ui/useCopied.js'
import { fileKind, fileUrl, hasSource, parseFileRef, type FileKind, type FileLook } from './feedFiles.js'
import { TabFrame, type TabStatus } from './ChatSidePanel.js'
import { useDownload } from './Download.js'
import { FileHintBand } from './FileHintBand.js'
import { needsMore } from './fileNeeds.js'
import { useFileOpening } from './fileOpening.js'
import { useTabHost } from './liveTabs.js'
import { openedFile } from './openedFiles.js'
import type { TabViewProps } from './useChatPanel.js'
import { useFilePlaces } from './useFilePlaces.js'
import { useFileStart, type FileRead } from './useFileStart.js'
import './liveTab.css'
import './chatFile.css'

/** What a tab reads of a file. Rendering markdown costs far more than showing text; a page cut in two is no page. */
const TAB_BYTES: Record<FileKind, number> = { text: 524_288, code: 524_288, other: 524_288, markdown: 131_072, html: 4_194_304 }
/** The text shown at most: an HTML with pictures inside is read further than it is worth showing. */
const SHOWN_CHARS = 524_288
const COPIED_MS = 2_000

/**
 * A file of the chat by the `ref` of its tab: what it is called, its address now, and what has been read of it. `own` —
 * one the page holds itself, opened from the person's device (BTN-2382): it has no address.
 */
export function useTabFile(ref: string | undefined, wanted = true, own: File | null = null) {
  const live = useLive()
  const [attempt, setAttempt] = useState(0)
  const source = useMemo(() => (own !== null ? { name: own.name } : ref === undefined ? null : parseFileRef(ref)), [ref, own])
  const url = source === null || !('session' in source) ? null : fileUrl(source, live)
  const kind = fileKind(source?.name ?? '')
  const read = useFileStart(own ?? url, attempt, { bytes: wanted ? TAB_BYTES[kind] : null, cache: 'no-store' })
  return { source, url, kind, read, again: () => setAttempt((now) => now + 1) }
}

export function fileStatus(read: FileRead, again: () => void): TabStatus {
  if (read.is === 'reading') return { is: 'loading' }
  if (read.is === 'gone') return { is: 'gone', text: t.session.chat.share.goneTip }
  if (read.is === 'error') return { is: 'error', error: read.error, onRetry: again }
  return { is: 'ready' }
}

/**
 * A file of the chat the page shows by itself (BTN-2217). An HTML waits here for the session's browser and goes to a live
 * tab; with none, or a late one, it stays here in the isolated frame (BTN-2476).
 */
export function FileTab({ tab, onClose, onSwap }: TabViewProps) {
  const words = t.session.chat.file
  const [own] = useState(() => openedFile(tab.ref))
  const { source, url, kind, read, again } = useTabFile(tab.file?.ref ?? tab.ref, true, own)
  const [look, setLook] = useState<FileLook>('preview')
  const { box, menu } = useFilePlaces({ tab, file: source && { ref: tab.ref, name: source.name, kind }, read, look, onLook: setLook })
  const start = read.is === 'read' ? read.start : null
  // One element for one text: the field beside the tab draws it anew at each reply, and laying a page out costs much.
  const laidOut = useMemo(() => (start === null || kind !== 'markdown' ? null : <SessionMarkdown text={start.text} lines />), [start?.text, kind])
  const host = useTabHost()
  const opening = useFileOpening(kind === 'html' && host !== null && host.session !== '' ? host.session : null, tab.file, own !== null)
  const more = useMemo(() => start !== null && kind === 'html' && needsMore(start.text), [start?.text, kind])
  const page = look === 'preview' && opening?.waits === true && opening.state.is === 'ready' ? opening.state.page : null
  useLayoutEffect(() => {
    if (page === null) return
    onSwap?.({ kind: 'page', ref: page, title: tab.title, file: tab.file! })
    opening!.moved()
  }, [page])
  const waits = look === 'preview' && opening?.waits === true
  const plain = opening !== null && look === 'preview' && start !== null && !waits
  useEffect(() => {
    if (plain) opening.see()
  }, [plain])
  if (source === null || (url === null && own === null)) return <TabFrame status={{ is: 'gone', text: t.session.chat.share.goneTip }} onClose={onClose} />
  const raw = !hasSource(kind) || look === 'source'
  return (
    <TabFrame
      status={waits && read.is !== 'gone' && read.is !== 'error' ? { is: 'loading' } : fileStatus(read, again)}
      onClose={onClose}
      tools={
        <>
          {hasSource(kind) && <LookSwitch look={look} onLook={setLook} />}
          <span className="file-tools__room" />
          {start !== null && start.text !== '' && <CopyText text={start.text} whole={start.whole} />}
          {url !== null && read.is !== 'gone' && <DownloadButton name={source.name} url={url} />}
        </>
      }
      foot={start !== null && <CutLine start={start} raw={raw} />}
    >
      {start === null ? null : start.text === '' ? (
        <p className="file-view__empty">{words.empty}</p>
      ) : raw ? (
        <SourceView text={start.text} kind={kind} box={box} />
      ) : kind === 'markdown' ? (
        <div ref={box} className="file-view file-view--markdown">
          {laidOut}
        </div>
      ) : (
        <>
          {opening !== null && <FileHintBand opening={opening} beside={more} appear={own !== null} />}
          <PageView html={start.text} name={source.name} />
        </>
      )}
      {menu}
    </TabFrame>
  )
}

export function LookSwitch({ look, onLook }: { look: FileLook; onLook: (look: FileLook) => void }) {
  const words = t.session.chat.file
  return (
    <div className="segmented" role="group" aria-label={words.look}>
      {(['preview', 'source'] as const).map((each) => (
        <button key={each} type="button" className={each === look ? 'segmented__item segmented__item--on' : 'segmented__item'} aria-pressed={each === look} onClick={() => onLook(each)}>
          {words[each]}
        </button>
      ))}
    </div>
  )
}

export function CopyText({ text, whole }: { text: string; whole: boolean }) {
  const words = t.session.chat.file
  const { copied, press } = useCopied(COPIED_MS)
  if (!canCopy()) return null
  const tip = copied ? words.copied : whole ? words.copy : words.copyStart
  return (
    <Tipped inline acts tip={tip}>
      <button type="button" className="icon-button live-tools__button" aria-label={tip} onClick={() => press(text)}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </Tipped>
  )
}

export function DownloadButton({ name, url }: { name: string; url: string }) {
  const { press, already } = useDownload(name, url)
  return (
    <>
      {already}
      <Tipped inline acts tip={t.session.chat.share.download(name)}>
        <a className="icon-button live-tools__button" href={url} download={name} aria-label={t.session.chat.share.download(name)} onClick={press}>
          <DownloadIcon />
        </a>
      </Tipped>
    </>
  )
}

/** Says that the end of the file is not here; the whole of it is a download away. */
export function CutLine({ start, raw }: { start: FileStart; raw: boolean }) {
  if (start.whole && (!raw || start.text.length <= SHOWN_CHARS)) return null
  return <div className="file-view__cut">{t.session.chat.file.cut(start.size === null ? null : t.card.attachment.size(start.size))}</div>
}

interface SourceProps {
  text: string
  kind: FileKind
  box: Ref<HTMLElement>
  /** The number of the text's first line. */
  from?: number
  /** The lines lit in it, by their numbers. */
  spot?: { line: number; lines: number } | null
  label?: string
}

/** The text as it is in the file: code by numbered lines that never wrap, a text and a log wrapped. */
export function SourceView({ text, kind, box, from = 1, spot = null, label }: SourceProps) {
  const shown = text.length > SHOWN_CHARS ? text.slice(0, SHOWN_CHARS) : text
  // Two columns of one text each: a row of its own for each of ten thousand lines takes the page a second.
  const numbers = useMemo(() => shown.replace(/\n$/, '').split('\n').map((_, index) => index + from).join('\n'), [shown, from])
  if (kind === 'text') return <pre ref={box as Ref<HTMLPreElement>} className="file-view file-view--text" tabIndex={0}>{shown}</pre>
  const lit = spot !== null && <span className="file-view__spot" style={{ '--at': spot.line - from, '--lines': spot.lines } as CSSProperties} />
  return (
    <div ref={box as Ref<HTMLDivElement>} className="file-view file-view--code" tabIndex={0} aria-label={label}>
      <pre className="file-view__numbers" aria-hidden="true">{lit}{numbers}</pre>
      <pre className="file-view__lines">{lit}{shown}</pre>
    </div>
  )
}

/**
 * HTML of a session without a browser: an empty page of ours with a policy of its own gets the text by a
 * message. Its scripts run, and with no origin (`sandbox` without `allow-same-origin`) they reach neither this page nor
 * the service. The page's own policy would go along into `srcdoc` and a blob, and no script would run there.
 */
function PageView({ html, name }: { html: string; name: string }) {
  const sent = useRef(false)
  return (
    <iframe
      className="file-view__page"
      sandbox="allow-scripts"
      src="/file-frame.html"
      title={name}
      onLoad={(event) => {
        // What is written into the frame loads once more.
        if (sent.current) return
        sent.current = true
        event.currentTarget.contentWindow?.postMessage(html, '*')
      }}
    />
  )
}
