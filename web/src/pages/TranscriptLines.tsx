import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { useId, useState } from 'react'
import type { Ask } from '../../../src/sessions/ask.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatFullTime, formatLineTime, formatSavedTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { CompactIcon } from '../ui/icons.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { Tipped } from '../ui/Tipped.js'
import { AnswerCard, AskCard } from './AskPanel.js'
import { ShareCard } from './ShareCard.js'
import { SentFiles, Thumbs } from './Thumbs.js'
import { isReply } from './sentLines.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import type { ChatTarget } from './TranscriptWindow.js'

/** A user's message longer than this is folded, like the task prompt a session starts with. */
const FOLD_LINES = 8
const FOLD_CHARS = 600

interface LineProps {
  line: FeedLine
  chat: ChatTarget | undefined
  asks: Map<string, Ask>
  media: TranscriptMedia
  onOpen: (place: number) => void
  /** The address of file `index` the session sent the user by call `tool`. */
  sharedUrl: (tool: string, index: number) => string
}

/** A line that is no call: a text of the session, a reply of the user, a question, files the session sent, an error. */
export function Line({ line, chat, asks, media, onOpen, sharedUrl }: LineProps) {
  if (line.ask !== undefined) return <AskCard ask={line.ask} answers={line.ask.id === chat?.session.ask?.id ? null : {}} />
  if (isReply(line)) {
    return (
      <>
        {line.answers !== undefined && Object.keys(line.answers.answers).length > 0 && (
          <AnswerCard answers={line.answers.answers} ask={line.answers.ask === undefined ? undefined : asks.get(line.answers.ask)} />
        )}
        {(line.text !== '' || (line.files?.length ?? 0) > 0) && <UserBubble text={line.text} files={line.files ?? []} media={media} onOpen={onOpen} />}
      </>
    )
  }
  if (line.share !== undefined && line.tool !== undefined) {
    const tool = line.tool
    return <ShareCard tool={tool} share={line.share} url={(index) => sharedUrl(tool, index)} media={media} onOpen={onOpen} />
  }
  if (line.kind === 'compact') {
    return (
      <span className="transcript__compact" role="separator">
        <CompactIcon />
        {t.session.compactLine(line.saved === undefined ? null : formatSavedTokens(line.saved))}
      </span>
    )
  }
  if (line.kind === 'text') return <SessionMarkdown text={line.text} />
  if (line.kind === 'image') return <Thumbs places={media.byTool.get(line.tool ?? '') ?? []} items={media.items} onOpen={onOpen} />
  return <span className="transcript__plain">{line.notice === undefined ? line.text : say(line.notice)}</span>
}

/** Hours and minutes, the date and the seconds in the tip; `hover` shows it only while the line is pointed at. */
export function LineTime({ at, hover = false }: { at: string; hover?: boolean }) {
  if (at === '') return null
  return (
    <Tipped inline align="start" className={`transcript__time${hover ? ' transcript__time--hover' : ''}`} tip={formatFullTime(at)}>
      <time dateTime={at}>{formatLineTime(at)}</time>
    </Tipped>
  )
}

interface BubbleProps {
  text: string
  files: string[]
  media: TranscriptMedia
  onOpen: (place: number) => void
}

/**
 * A message of the user on the right: their words, a long one folding with its toggle right under them, then the files
 * they sent, pictures as thumbnails, parted from the words by a line across the bubble (BTN-1504).
 */
export function UserBubble({ text, files, media, onOpen }: BubbleProps) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const long = text.split('\n').length > FOLD_LINES || text.length > FOLD_CHARS
  return (
    <div className={`bubble${text !== '' && files.length > 0 ? ' bubble--split' : ''}`}>
      {text !== '' && <FoldBody id={bodyId} open={!long || open} preview={long}><span className="transcript__plain bubble__text">{text}</span></FoldBody>}
      {long && (
        <FoldToggle className="bubble__more" aria-controls={bodyId} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.session.showLess : t.session.showMore}
        </FoldToggle>
      )}
      <SentFiles files={files} media={media} onOpen={onOpen} />
    </div>
  )
}
