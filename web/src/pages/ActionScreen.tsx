import { useState } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { say } from '../i18n/index.js'
import { Typed } from '../ui/Typed.js'

const ACTION_PACE = { charMs: 12, pauseMs: 0 }

/**
 * The current action of the lead block on a small screen: a new line types in while the previous one scrolls away.
 * `delay` holds the first line back, so a block being taken prints only once its frame is drawn; `still` at mount
 * shows the first line as it is, the later ones still type in.
 */
export function ActionScreen({ line, delay = 0, still = false }: { line: FeedLine; delay?: number; still?: boolean }) {
  const key = `${line.at} ${line.text}`
  const [shown, setShown] = useState<{ key: string; line: FeedLine; previous: FeedLine | null; first: boolean }>({ key, line, previous: null, first: true })
  /** The line that stands: its slide in is over or never was. */
  const [stillKey, setStillKey] = useState(still ? key : null)
  if (shown.key !== key) setShown({ key, line, previous: shown.line, first: false })
  const text = textOf(line)
  const quiet = key === stillKey
  // A slide that is over leaves nothing to play again when the row moves in the list and the browser restarts its animations.
  const settle = (animation: string) => {
    if (animation === 'screen-in') setStillKey(shown.key)
    if (animation === 'screen-out') setShown((current) => ({ ...current, previous: null }))
  }

  return (
    <div className={`block__action screen screen--${line.kind}`} title={text} onAnimationEnd={(event) => settle(event.animationName)}>
      {shown.previous !== null && (
        <p key={`out ${key}`} className="screen__line screen__line--out" aria-hidden="true">
          {textOf(shown.previous)}
        </p>
      )}
      <Typed key={key} parts={[text]} pace={ACTION_PACE} className={quiet ? 'screen__line screen__line--still' : 'screen__line'} delay={shown.first ? delay : 0} still={quiet} unqueued />
    </div>
  )
}

/** A service diagnostic is translated, as in the transcript. */
function textOf(line: FeedLine): string {
  return line.notice === undefined ? line.text : say(line.notice)
}
