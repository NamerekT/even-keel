import { useEffect, useRef, useState } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { language, say, t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useLive } from '../live/context.js'
import { MicIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import {
  dictationProblem,
  recognitionLanguage,
  saidText,
  speechRecognitionOf,
  type DictationProblem,
  type SpeechRecognitionLike,
} from './dictation.js'
import { projectName } from '../projectLookup.js'
import { troubleText, type DictationTrouble } from './DictationBanner.js'
import { clockOf } from './recording.js'
import { useDictationField } from './useDictationField.js'
import { canDictateLive, dictatesLiveNow, useLiveDictation } from './useLiveDictation.js'
import { canRecord, recordsNow, useRecording } from './useRecording.js'

interface Props {
  /** The project of the chat: its names are among the words live dictation expects. */
  project?: string
  text: string
  onText: (text: string) => void
  sending: boolean
  /** On a touch screen, where the button has no tip: why it does not write, `null` once that is over. The same function on every render. */
  onTrouble?: (trouble: DictationTrouble | null) => void
}

const RECOGNIZER = typeof window === 'undefined' ? null : speechRecognitionOf(window)

/**
 * The microphone of a chat field. With a Google key (BTN-1532) the words come into the field as they are said, in
 * whatever language, until the second press; sending waits for the last of them. With LiteLLM set (BTN-1391), and while
 * Google refuses, a press records, the second one stops and the service
 * transcribes the sound in whatever language it was spoken; the text comes after the stop. Otherwise, and for a
 * while after the model refused, it is the browser's recognition (BTN-1343): what is heard goes into the field as it comes,
 * in the browser's first language, and a second press, a pause, typing or sending stops it. No button where the page
 * can do neither, or is not on HTTPS; no tip on a touch screen, where a refusal goes to `onTrouble` (BTN-2372).
 */
export function DictateButton({ project, text, onText, sending, onTrouble }: Props) {
  const coarse = useCoarsePointer()
  const { state } = useLive()
  const [listening, setListening] = useState(false)
  const [problem, setProblem] = useState<DictationProblem | null>(null)
  const recognizer = useRef<SpeechRecognitionLike | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const field = useDictationField({
    text,
    onText,
    field: () => button.current?.closest('form')?.querySelector<HTMLTextAreaElement>('.chat__text') ?? null,
    // Typing while the browser listens hands the field back to the keyboard.
    onEdit: () => recognizer.current?.abort(),
  })
  const hasLive = canDictateLive && state?.dictationLive === true
  const words = !hasLive || project === undefined ? [] : [projectName(state, project), state.projectKeys[project]].filter((word) => word != null)
  const live = useLiveDictation({ field, onText, sending, words, button })
  const recording = useRecording(field.final, sending)

  useEffect(() => {
    if (sending) recognizer.current?.abort()
  }, [sending])

  useEffect(() => () => recognizer.current?.abort(), [])

  const { phase, refusal } = recording
  const liveNow = live.phase === 'recording'
  const recordingNow = phase === 'recording' || liveNow
  const waiting = phase === 'transcribing' || live.phase === 'finishing'
  const active = listening || recordingNow || live.phase === 'opening'
  const shown = active || waiting ? null : (problem ?? refusal ?? live.refusal)
  // Google refused while the person speaks: why the words stopped coming.
  const instead = recordingNow || waiting ? live.recorded : null

  const forget = () => {
    setProblem(null)
    recording.forget()
    live.forget()
  }

  // Another draft came under the button: the refusal was of the last one.
  useEffect(() => forget, [onText])

  // A refusal read while the recording goes on: forgotten, it would have the button promise live words again.
  const [read, setRead] = useState<Notice | null>(null)
  const why = shown ?? (instead === read ? null : instead)
  useEffect(() => {
    if (coarse) onTrouble?.(why === null ? null : { why, dismiss: () => (why === instead ? setRead(instead) : forget()) })
    return () => onTrouble?.(null)
  }, [coarse, why, onTrouble])

  const records = canRecord && state?.dictation === true
  if (!hasLive && !records && RECOGNIZER === null) return null

  const listen = () => {
    if (RECOGNIZER === null) return
    const next = new RECOGNIZER()
    next.lang = recognitionLanguage(navigator.languages, language)
    // Chrome on Android repeats earlier phrases in a continuous session, so a phone stops at the first pause.
    next.continuous = !coarse
    next.interimResults = true
    next.onresult = (event) => field.interim(saidText(event.results))
    next.onerror = (event) => setProblem(dictationProblem(event.error))
    next.onend = () => {
      if (recognizer.current === next) recognizer.current = null
      setListening(false)
    }
    field.begin()
    recognizer.current = next
    setProblem(null)
    setListening(true)
    try {
      next.start()
    } catch {
      recognizer.current = null
      setListening(false)
      setProblem('failed')
    }
  }

  const start = () => {
    forget()
    if (hasLive && (dictatesLiveNow() || (!records && RECOGNIZER === null))) live.start()
    else if (recordsNow(state?.dictation === true) || RECOGNIZER === null) {
      field.begin()
      recording.start()
    } else listen()
  }

  const clock = clockOf(liveNow ? live.elapsed : recording.elapsed)
  const texts = t.session.chat.dictate
  const label =
    live.phase === 'opening' ? texts.opening
    : liveNow && live.recorded === null ? texts.live(clock)
    : recordingNow ? texts.recording(clock)
    : active ? texts.stop
    : live.phase === 'finishing' && live.recorded === null ? texts.finishing
    : waiting ? texts.transcribing
    : texts.start
  const tip = instead !== null ? `${label}. ${say(instead)}` : shown === null ? label : troubleText(shown)
  const modifiers = [shown !== null && 'chat__dictate--problem', recordingNow && 'chat__dictate--recording', waiting && 'chat__dictate--waiting']
  return (
    // On a touch screen a press opened the tip far from the button under an open keyboard (BTN-1898): the button's own look says it listens, `DictationBanner` why it does not.
    <Tipped inline tip={tip} off={coarse}>
      <button
        ref={button}
        type="button"
        className={['chat__icon', 'chat__dictate', ...modifiers.filter(Boolean)].join(' ')}
        aria-label={label}
        aria-pressed={active}
        aria-busy={waiting}
        disabled={(sending && !recordingNow) || waiting}
        onClick={() => {
          if (live.phase === 'opening' || liveNow) live.stop()
          else if (recordingNow) recording.stop()
          else if (listening) recognizer.current?.stop()
          else start()
        }}
      >
        {waiting ? <span className="chat__dictate-spinner" aria-hidden="true" /> : <MicIcon />}
        {recordingNow && <span className="chat__dictate-clock">{clock}</span>}
      </button>
    </Tipped>
  )
}
