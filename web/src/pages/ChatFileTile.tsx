import { useEffect, useRef, useState, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { MarkdownGlance } from '../ui/SessionMarkdown.js'
import { fileKind, useChatFiles, type ChatFile, type FileKind } from './feedFiles.js'
import { Download } from './Download.js'
import { FileFace, GoneFile, TileName } from './Thumbs.js'
import { useFileStart } from './useFileStart.js'
import { useLift } from './useTileDrag.js'
import './chatFile.css'

/** What a tile reads of a file: some lines, and a page's styles, which stand before what it shows. */
const GLANCE_BYTES: Record<FileKind, number> = { text: 4_096, code: 4_096, markdown: 4_096, html: 262_144, other: 1 }
/** A tile this far from the view is read already, px. */
const NEAR = '400px'

/** Whether the element has been near the view: a long chat does not read all its files at once. */
function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (seen || ref.current === null) return
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setSeen(true), { rootMargin: NEAR })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [seen])
  return seen
}

/**
 * A file of the chat that is no picture or video (BTN-2217): a tile of one size from the first frame, the start of its
 * content coming up inside it; a press shows the file beside the chat. One the page cannot show keeps its icon and is
 * downloaded.
 */
export function ChatFileTile({ file }: { file: ChatFile }) {
  const chat = useChatFiles()
  const box = useRef<HTMLSpanElement>(null)
  const seen = useSeen(box)
  const kind = fileKind(file.name)
  const read = useFileStart(file.url, 0, { bytes: seen ? GLANCE_BYTES[kind] : null, waits: file.sent })
  const [opening, setOpening] = useState(false)
  const lift = useLift({ file }, file.name, 'file')
  if (read.is === 'gone') return <GoneFile name={file.name} />
  if (kind === 'other' || chat === null) {
    return (
      <span ref={box}>
        <Download name={file.name} url={file.url} />
      </span>
    )
  }
  const open = async () => {
    setOpening(true)
    await chat.open(file)
    setOpening(false)
  }
  return (
    <span ref={box} className="thumb-item">
      <button type="button" className="thumb-link thumb-open" {...lift} aria-label={t.session.chat.file.open(file.name)} aria-busy={opening || undefined} disabled={opening} onClick={() => void open()}>
        <FileFace name={file.name}>{read.is === 'read' && read.start.text.trim() !== '' && <Glance kind={kind} text={read.start.text} />}</FileFace>
        <TileName name={file.name} />
      </button>
    </span>
  )
}

/** The page's own policy, which a `srcdoc` takes along, would let a picture of it ask Even Keel's addresses. */
const GLANCE_POLICY = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`

/** The start of the file itself, too small to read whole; nothing in it takes a press or runs. */
function Glance({ kind, text }: { kind: FileKind; text: string }) {
  return (
    <span className={`file-glance file-glance--${kind}`} inert>
      {kind === 'html' ? (
        <iframe sandbox="" srcDoc={GLANCE_POLICY + text} tabIndex={-1} title="" loading="lazy" />
      ) : kind === 'markdown' ? (
        <MarkdownGlance text={text} />
      ) : (
        <span className="file-glance__lines">{text}</span>
      )}
    </span>
  )
}
