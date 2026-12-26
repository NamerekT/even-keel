import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { memo, useCallback, useEffect, useId, useState } from 'react'
import type { Ask } from '../../../src/sessions/ask.js'
import { plainNotes, type PageNote } from '../../../src/sessions/page-note.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatFullTime, formatLineTime, formatSavedTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { CompactIcon, KeyIcon } from '../ui/icons.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { RefText } from '../ui/taskRefs.js'
import { Tipped } from '../ui/Tipped.js'
import { AnswerCard, AskLine } from './AskPanel.js'
import { DeliveryMark } from './DeliveryMark.js'
import { LimitStopLine } from './LimitStopLine.js'
import { AgoTime, CopyMessage, MessageFoot } from './MessageFoot.js'
import { MessageMenu } from './MessageMenu.js'
import { afterLayout } from './feedLayout.js'
import { PeerLine } from './PeerLine.js'
import { SentFiles } from './SentFiles.js'
import { ShareCard } from './ShareCard.js'
import { SignInCard, type SignInEntry } from './SignInCard.js'
import { InboxThumb, Thumbs } from './Thumbs.js'
import { isReply, type FeedMark } from './sentLines.js'
import { ToolGroup } from './ToolCalls.js'
import type { FeedEntry } from './toolGroups.js'
import { isAgentText } from './turnEnds.js'
import { messageParts, type MessagePart } from './chatQuote.js'
import { fileName } from './feedLine.js'
import { ChatSource, FileSource } from './QuoteFrom.js'
import type { TranscriptMedia } from './transcriptMedia.js'

/** A user's message longer than this is folded, like the task prompt a session starts with. */
const FOLD_LINES = 8
const FOLD_CHARS = 600

/** How many entries at the feed's end are always laid out: the last message's menu and the turn's new lines never wait on a scroll. */
const LAID_OUT = 6

interface ListProps {
  entries: FeedEntry[]
  /** How many of them came above the chat's opening place (BTN-1920): an entry keeps its key, and so its state, as more come. */
  prepended?: number
  /** The delivery marks of the user's messages; a sent line and the transcript line that lands for it share a key. */
  marks: Map<FeedLine, FeedMark>
  /** The entry of the agent's last message, which carries the menu with "Accept as answer" and "Copy text" (BTN-1363). */
  lastText: number
  /** The entries that end a finished turn: each holds the message's foot (`turnEnds`, BTN-1954). */
  ends: Set<number>
  /** The question the session waits on: its card takes the answer in the panel under the chat. */
  pending: string | undefined
  asks: Map<string, Ask>
  media: TranscriptMedia
  onOpen: (place: number) => void
  sharedUrl: (tool: string, index: number) => string
  onAccept: (() => void) | undefined
  /** The session's sign-in card (BTN-2024): it takes the place of entry `at`, its refusal; at the feed's end without one. */
  signIn?: SignInEntry | undefined
  /** Opens another session of the task: the one the work went on in after a stop on the limit. */
  onSession: ((sessionId: string) => void) | undefined
}

/**
 * The feed's lines. It draws again only when the feed changed, never on a live state event that left it alone, and a
 * line draws again only when what it shows changed (BTN-1919): a long chat would otherwise lay out hundreds of lines
 * several times a second while sessions work.
 */
export const TranscriptLines = memo(function TranscriptLines({ entries, prepended = 0, marks, lastText, ends, pending, asks, media, onOpen, sharedUrl, onAccept, signIn, onSession }: ListProps) {
  const sized = useSized(-prepended, entries.length - prepended)
  const far = entries.length - LAID_OUT
  const card = signIn === undefined ? null : <SignInCard card={signIn.card} onOther={signIn.onOther} otherTip={signIn.otherTip} />
  return (
    <ol className="transcript__lines">
      {entries.map((entry, index) => {
        const key = index - prepended
        const skip = index < far ? (key >= sized.from && key < sized.to ? ' transcript__entry--far transcript__entry--skip' : ' transcript__entry--far') : ''
        if (index === signIn?.at) return <li key={key} className={`transcript__entry transcript__entry--sign-in${skip}`}>{card}</li>
        if (entry.kind === 'gap') {
          return (
            <li key={key} className="transcript__gap">
              <LineTime at={entry.at} />
            </li>
          )
        }
        if (entry.kind === 'limitStop') {
          return (
            <li key={key} className="transcript__entry">
              <AgoTime at={entry.stop.at} hover />
              <LimitStopLine stop={entry.stop} onSession={onSession} />
            </li>
          )
        }
        if (entry.kind === 'tools') {
          return (
            <li key={key} className={`transcript__entry transcript__entry--tools${skip}`} data-at={entry.calls[0]!.line.at}>
              <AgoTime at={entry.calls[0]!.line.at} hover />
              <Tools calls={entry.calls} media={media} onOpen={onOpen} />
            </li>
          )
        }
        const mark = marks.get(entry.line)
        const line = <Line line={entry.line} pending={pending} asks={asks} media={media} onOpen={onOpen} sharedUrl={sharedUrl} failure={entry.failure} />
        const end = ends.has(index)
        return (
          <li key={mark?.key ?? key} className={`transcript__entry transcript__entry--${entry.line.kind}${skip}`} data-answer={isAgentText(entry) ? '' : undefined} data-at={entry.line.at} data-by={isReply(entry.line) ? 'person' : isAgentText(entry) || entry.line.ask !== undefined ? 'agent' : undefined}>
            {isReply(entry.line) ? (
              <span className="transcript__stamp">
                <CopyMessage text={plainNotes(entry.line.text)} fade />
                {mark !== undefined && <DeliveryMark delivery={mark.delivery} reason={mark.reason} at={entry.line.at} />}
                <AgoTime at={entry.line.at} />
              </span>
            ) : (
              !end && <AgoTime at={entry.line.at} hover />
            )}
            {index === lastText ? (
              <MessageMenu text={entry.line.text} onAccept={onAccept}>
                {line}
              </MessageMenu>
            ) : (
              line
            )}
            {end && <MessageFoot text={entry.line.text} at={entry.line.at} {...(index === lastText && onAccept !== undefined && { onAccept })} />}
          </li>
        )
      })}
      {signIn !== undefined && signIn.at === -1 && <li className="transcript__entry transcript__entry--sign-in">{card}</li>}
    </ol>
  )
})

/**
 * The keys of the entries the browser has laid out whole at least once (BTN-1935), `from` up to `to`. A far entry skips
 * its layout only then: its `contain-intrinsic-block-size: auto` has remembered its real height by the end of that
 * frame, so the feed's height no longer changes under a scroll as entries come into view for the first time. The range
 * follows the feed by `afterLayout`, at both ends: an earlier part of the chat comes above (BTN-1920).
 */
function useSized(first: number, last: number): { from: number; to: number } {
  const [sized, setSized] = useState({ from: 0, to: 0 })
  useEffect(() => {
    if (first === sized.from && last === sized.to) return
    if (first >= sized.from && last < sized.to) return setSized({ from: first, to: last })
    return afterLayout(() => setSized({ from: first, to: last }))
  }, [first, last, sized])
  return sized
}

const pictured = (media: TranscriptMedia, tool: string | undefined) => (media.byTool.get(tool ?? '')?.length ?? 0) > 0

/** A group of calls draws again when its calls changed, or the pictures of a call that has some. */
const Tools = memo(ToolGroup, (a, b) =>
  a.onOpen === b.onOpen &&
  a.calls.length === b.calls.length &&
  a.calls.every((call, index) => {
    const other = b.calls[index]!
    return call.line === other.line && call.failure === other.failure && call.interrupted === other.interrupted && call.expired === other.expired && call.stopped === other.stopped
  }) &&
  (a.media === b.media || a.calls.every((call) => !pictured(a.media, call.line.tool) && !pictured(b.media, call.line.tool))),
)

interface LineProps {
  line: FeedLine
  pending: string | undefined
  asks: Map<string, Ask>
  media: TranscriptMedia
  onOpen: (place: number) => void
  /** The address of file `index` the session sent the user by call `tool`. */
  sharedUrl: (tool: string, index: number) => string
  /** Why the line's message did not reach the other session. */
  failure: string | undefined
}

/** What a line shows besides itself: a text never looks at the pictures or the questions. */
function sameLine(a: LineProps, b: LineProps): boolean {
  const { line } = a
  if (line !== b.line || a.onOpen !== b.onOpen || a.sharedUrl !== b.sharedUrl || a.failure !== b.failure) return false
  if (line.ask !== undefined) return (line.ask.id === a.pending) === (line.ask.id === b.pending)
  if (isReply(line)) {
    const asked = line.answers?.ask
    return (asked === undefined || a.asks.get(asked) === b.asks.get(asked)) && ((line.files?.length ?? 0) === 0 || a.media === b.media)
  }
  if ((line.share !== undefined && line.tool !== undefined) || line.kind === 'image') return a.media === b.media
  return true
}

/** A line that is no call: a text of the session, a reply of the user, a question, files the session sent, a message between sessions, an error. */
const Line = memo(function Line({ line, pending, asks, media, onOpen, sharedUrl, failure }: LineProps) {
  if (line.ask !== undefined) return <AskLine ask={line.ask} open={line.ask.id === pending} />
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
  if (line.secret !== undefined) {
    const { name, outcome, declined, kept } = line.secret
    const words = t.session.chat.secretLine
    return (
      <span className={`transcript__secret transcript__secret--${outcome}`}>
        <KeyIcon />
        {declined === undefined ? words[outcome](name) : words.partly(name, declined)}
        {kept !== undefined && words.besides(kept)}
      </span>
    )
  }
  if (line.peer !== undefined) return <PeerLine line={line} peer={line.peer} failure={failure} />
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
}, sameLine)

/** The time of a pause's divider: hours and minutes, the date and the seconds in the tip. */
export function LineTime({ at }: { at: string }) {
  if (at === '') return null
  return (
    <Tipped inline align="start" className="transcript__time" tip={formatFullTime(at)}>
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
  const read = plainNotes(text)
  const long = read.split('\n').length > FOLD_LINES || read.length > FOLD_CHARS
  const parts = messageParts(text)
  const shots = parts.flatMap((part) => ('note' in part && part.note.shot !== null ? [part.note.shot] : []))
  const others = shots.length === 0 ? files : files.filter((file) => !shots.includes(sentName(file)))
  // A quote of the feed (BTN-2028) is drawn as a quote, not as lines of `>`.
  const words = parts.some((part) => !('quote' in part) || part.quote) ? (
    <div className="transcript__plain bubble__text bubble__text--quoted">
      {parts.map((part, index) =>
        'note' in part ? (
          <PageNoteLine key={index} note={part.note} words={wordsAt(parts[index + 1])} files={files} media={media} onOpen={onOpen} />
        ) : 'file' in part ? (
          <blockquote key={index} className="bubble__quote">
            <FileSource quote={part.file} />
            {part.file.text}
            {part.file.cut === true && '…'}
          </blockquote>
        ) : 'note' in (parts[index - 1] ?? {}) && !part.quote ? null : part.quote ? (
          <blockquote key={index} className="bubble__quote">
            {part.source !== undefined && <ChatSource source={part.source} />}
            <RefText text={part.text} />
          </blockquote>
        ) : (
          <p key={index} className="bubble__words">
            <RefText text={part.text} />
          </p>
        ),
      )}
    </div>
  ) : (
    <span className="transcript__plain bubble__text">
      <RefText text={read} />
    </span>
  )
  return (
    <div className={`bubble${text !== '' && others.length > 0 ? ' bubble--split' : ''}`}>
      {text !== '' && (long ? <FoldBody id={bodyId} open={open} preview>{words}</FoldBody> : words)}
      {long && (
        <FoldToggle className="bubble__more" aria-controls={bodyId} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.session.showLess : t.session.showMore}
        </FoldToggle>
      )}
      <SentFiles files={others} media={media} onOpen={onOpen} />
    </div>
  )
}

/** The name a file was sent under: the inbox numbers a repeated one. */
const sentName = (file: string): string => fileName(file).replace(/ \(\d+\)(?=\.[^.]+$)/, '')

/** The person's own words right under a place. */
const wordsAt = (part: MessagePart | undefined): string | null => (part === undefined || !('quote' in part) || part.quote ? null : part.text)

/** A place of a page in a sent message (BTN-2222): its number, its picture or what it is, and what was said of it. What the agent alone needs is not shown. */
function PageNoteLine({ note, words, files, media, onOpen }: { note: PageNote; words: string | null } & Pick<BubbleProps, 'files' | 'media' | 'onOpen'>) {
  const file = note.shot === null ? undefined : files.find((each) => sentName(each) === note.shot)
  const place = file === undefined ? undefined : media.byFile.get(file)
  return (
    <div className="bubble__place">
      <span className="place-number">{note.n}</span>
      {place === undefined ? <span className="bubble__place-name">{note.of}</span> : <InboxThumb unnamed item={media.items[place]!} onOpen={() => onOpen(place)} />}
      {words !== null && (
        <p className="bubble__words">
          <RefText text={words} />
        </p>
      )}
    </div>
  )
}
