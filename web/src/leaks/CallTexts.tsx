import type { ReactNode } from 'react'
import type { CallIo } from '../../../src/sessions/callIo.js'
import { t } from '../i18n/index.js'
import { numberedLines } from '../pages/callView.js'
import { ReadFailure } from '../pages/ReadFailure.js'
import type { Block, CallRef } from './items.js'
import { useCallStart } from './keptRead.js'

/** How much of an answer the box holds: its start, the rest is in the chat. */
const START_LINES = 40
const START_CHARS = 6_000

/** How the heaviest answer begins: a box of one height whatever comes, its lines numbered. */
export function AnswerStart({ title, call }: { title: string; call: CallRef | null }) {
  const { read, retry } = useCallStart(call)
  const words = t.leaks.window.inside
  const output = read.state === 'ok' ? read.data?.output : undefined
  return (
    <section className="finding__part">
      <h3 className="finding__label">{title}</h3>
      {read.state === 'failed' ? (
        <ReadFailure error={read.error} onRetry={retry} />
      ) : read.state === 'waiting' ? (
        <Room>
          <span className="skeleton__block finding__bone" role="status" aria-label={t.common.reading} />
        </Room>
      ) : output === undefined ? (
        <Room>{words.gone}</Room>
      ) : output.trim() === '' ? (
        <Room>{words.empty}</Room>
      ) : (
        <div className="finding__text finding__text--code finding__answer" tabIndex={0} role="group" aria-label={title}>
          {numberedLines(output.slice(0, START_CHARS), 1)
            .slice(0, START_LINES)
            .map((line, index) => (
              <span key={index} className="finding__line">
                <span className="finding__line-number">{line.number}</span>
                <span>{line.text}</span>
              </span>
            ))}
        </div>
      )}
    </section>
  )
}

const Room = ({ children }: { children: ReactNode }) => <div className="finding__text finding__answer finding__answer--none">{children}</div>

/** The command as it was typed, or every argument of another call on lines of its own. */
export function inputText({ input }: CallIo): string | null {
  if (input === undefined) return null
  if (typeof input.command === 'string') return input.command
  const lines = Object.entries(input).map(([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  return lines.length === 0 ? null : lines.join('\n')
}

/** The repeated call and its error whole. Tally's cut texts stand until they come, and stay when they do not. */
export function LoopTexts({ block }: { block: Extract<Block, { kind: 'loop' }> }) {
  const { read, retry } = useCallStart(block.call)
  const { parts, inside } = t.leaks.window
  const io = read.state === 'ok' ? read.data : null
  const text = (io === null ? null : inputText(io)) ?? block.text
  const error = io?.output === undefined || io.output.trim() === '' ? block.error : io.output
  return (
    <>
      <section className="finding__part" aria-busy={read.state === 'waiting'}>
        <h3 className="finding__label">{parts.call}</h3>
        <div className="finding__text finding__text--code finding__text--hold">{text}</div>
      </section>
      <section className="finding__part" aria-busy={read.state === 'waiting'}>
        <h3 className="finding__label">{parts.error}</h3>
        <div className="finding__text finding__text--code">{error}</div>
      </section>
      {read.state === 'failed' && <ReadFailure error={read.error} onRetry={retry} />}
      {read.state === 'ok' && io === null && <p className="finding__say">{inside.cut}</p>}
    </>
  )
}
