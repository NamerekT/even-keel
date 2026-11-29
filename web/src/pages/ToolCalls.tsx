import { useId, useState, type ReactNode } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { t } from '../i18n/index.js'
import { Tipped } from '../ui/Tipped.js'
import { fileName } from './feedLine.js'
import { Thumbs, ThumbStack } from './Thumbs.js'
import { summarize, toolKind, type Call, type EditTotal } from './toolGroups.js'
import type { TranscriptMedia } from './transcriptMedia.js'

interface Props {
  calls: Call[]
  media: TranscriptMedia
  onOpen: (place: number) => void
}

/**
 * The calls between two texts: one line that opens into the calls, or the call itself when it is alone. The group keeps
 * which calls are open, so a lone call opened before a second one joins stays open, and so does the group around it.
 */
export function ToolGroup({ calls, media, onOpen }: Props) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const id = useId()
  const keyOf = (call: Call, index: number) => call.line.tool ?? String(index)
  const row = (call: Call, index: number) => {
    const key = keyOf(call, index)
    const toggle = () => {
      const next = new Set(opened)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      setOpened(next)
      if (calls.length === 1) setOpen(next.has(key))
    }
    return <CallRow call={call} media={media} onOpen={onOpen} open={opened.has(key)} onToggle={toggle} />
  }
  if (calls.length === 1) return row(calls[0]!, 0)
  const summary = summarize(calls)
  return (
    <div className="tools">
      <div className="tools__head">
        <FoldToggle className="tools__toggle" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="tools__text">{t.session.chat.tools.summary(summary.counts)}</span>
          {summary.size !== null && <EditSize {...summary.size} />}
          {summary.failed > 0 && <span className="tools__failed">{t.session.chat.tools.failed(summary.failed)}</span>}
        </FoldToggle>
        {!open && <ThumbStack places={[...new Set(calls.flatMap((call) => media.byTool.get(call.line.tool ?? '') ?? []))]} items={media.items} onOpen={onOpen} />}
      </div>
      <FoldBody id={id} open={open}>
        <ul className="tools__calls">
          {calls.map((call, index) => (
            <li key={keyOf(call, index)}>{row(call, index)}</li>
          ))}
        </ul>
      </FoldBody>
    </div>
  )
}

interface CallProps {
  call: Call
  media: TranscriptMedia
  onOpen: (place: number) => void
  open: boolean
  onToggle: () => void
}

/** A call: its verb and subject; the shell command and the error open under it. */
function CallRow({ call, media, onOpen, open, onToggle }: CallProps) {
  const id = useId()
  const { line, failure, interrupted, expired } = call
  const more = line.detail !== undefined || failure !== null
  const mark = expired ? t.session.chat.tools.expired : interrupted ? t.session.chat.tools.interrupted : t.session.chat.tools.failure
  const head: ReactNode = (
    <>
      <CallText line={line} />
      {(line.added !== undefined || line.removed !== undefined) && <EditSize added={line.added ?? 0} removed={line.removed ?? 0} />}
      {failure !== null && <span className="tools__failed">{mark}</span>}
    </>
  )
  return (
    <div className="tools">
      <div className="tools__head">
        {more ? (
          <FoldToggle className="tools__toggle" aria-controls={id} aria-expanded={open} onClick={onToggle}>
            {head}
          </FoldToggle>
        ) : (
          <span className="tools__toggle">{head}</span>
        )}
        <Thumbs places={media.byTool.get(line.tool ?? '') ?? []} items={media.items} onOpen={onOpen} />
      </div>
      <FoldBody id={id} open={open}>
        {line.detail !== undefined && <pre className="tools__detail">{line.detail}</pre>}
        {failure !== null && <pre className="tools__detail tools__detail--failed">{failure}</pre>}
      </FoldBody>
    </div>
  )
}

/** "Read fake.ts": the verb muted, the subject plain, a file by its name with the whole path in the tip. */
function CallText({ line }: { line: FeedLine }) {
  const words = t.session.chat.tools
  const kind = toolKind(line.name)
  if (kind === 'run') return <span className="tools__text">{line.subject ?? words.ran}</span>
  const verb = kind === 'read' ? words.read : kind === 'search' ? words.search : kind !== 'edit' ? null : line.name === 'Write' ? words.write : words.edit
  if (verb === null || line.subject === undefined) return <span className="tools__text">{line.text}</span>
  return (
    <span className="tools__text">
      {verb}{' '}
      {kind === 'search' ? (
        <span className="tools__subject">{line.subject}</span>
      ) : (
        <Tipped inline align="start" className="tools__subject" tip={line.subject}>
          {fileName(line.subject)}
        </Tipped>
      )}
    </span>
  )
}

/** The lines an edit adds and removes: `+21 −3`. */
export function EditSize({ added, removed }: EditTotal) {
  return (
    <span className="edit-size" aria-label={t.session.chat.tools.size(added, removed)}>
      <span className="edit-size__added">+{added}</span>
      <span className="edit-size__removed">−{removed}</span>
    </span>
  )
}
