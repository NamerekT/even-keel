/** The lines the chat window sends: each stands in the feed until the transcript has it. */
import { useEffect, type RefObject } from 'react'
import type { SessionMail } from '../../../src/sessions/mail.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { Decision } from './askPick.js'
import type { Echo } from './composerHold.js'
import type { SentLine } from './sentLines.js'
import type { TranscriptFeed } from './useTranscriptFeed.js'

export function useSending({ sent, setSent, sentCount, older, recordedNow, localPictures, feed }: TranscriptFeed, mail: SessionMail | undefined, pinned: RefObject<boolean>) {
  // A new send takes the refused lines out of the feed: their text is back in the field, sent again or dropped.
  const addSent = (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision, first = false): Echo => {
    pinned.current = true
    for (const each of sent) if (each.failed && !each.hidden) each.release?.()
    const entry: SentLine = {
      id: sentCount.current++, line, after: older.pastNow.current.from + (recordedNow.current?.length ?? 0), midTurn, decision, first,
      seenMail: (mail?.mail ?? []).map(letter => letter.id),
      release: localPictures.add(files),
    }
    setSent(now => [...now.flatMap(each => !each.failed ? [each] : each.mailId === undefined ? [] : [{ ...each, hidden: true }]), entry])
    const change = (fields: Partial<SentLine>) => setSent(now => now.map(each => each.id === entry.id ? { ...each, ...fields } : each))
    return {
      retract: (landing) => change({ failed: true, landing }),
      taken: () => { if (decision !== undefined) change({ taken: true }) },
    }
  }

  // A send the service did not answer that found its line, queue line or letter after all: one delivered copy, and its
  // text goes from the field again.
  const landedNow = sent.filter(each => each.landing !== undefined && !each.hidden &&
    (!each.failed || each.mailId !== undefined || each.queueKey !== undefined || (feed !== null && !feed.unread.includes(each))))
  useEffect(() => {
    if (landedNow.length === 0) return
    for (const each of landedNow) each.landing!()
    const ids = new Set(landedNow.map(each => each.id))
    setSent(now => now.map(each => ids.has(each.id) ? { ...each, failed: false, landing: undefined } : each))
  }, [landedNow.map(each => each.id).join()])

  return addSent
}
