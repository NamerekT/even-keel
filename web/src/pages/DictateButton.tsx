import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { formatCombo } from '../hotkeys/combo.js'
import { useHotkeyLayout, useWindowHotkey } from '../hotkeys/useHotkeys.js'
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
import { toggleTip } from './TranscriptParts.js'
import { useDictationField } from './useDictationField.js'
import { canDictateLive, dictatesLiveNow, useLiveDictation } from './useLiveDictation.js'
import { canRecord, recordsNow, useRecording } from './useRecording.js'

interface Props {
  /** The project of the chat: its names are among the words live dictation expects. */
  project?: string
  text: string
  onText: (text: string) => void
  sending: boolean
  /** Another field than the message's: its owner holds its own keys and buttons by `handle` until the last words are in. */
  field?: () => HTMLTextAreaElement | null
  handle?: Ref<DictateHandle>
  /** The words of a recording whose field went away before they came; absent — they are dropped. */
  onLate?: (said: string) => void
  /** Another field over this one has the microphone and its key: a dictation into this one stops. */
  yields?: boolean
  /** On a touch screen, where the button has no tip: why it does not write, `null` once that is over. The same function on every render. */
  onTrouble?: (trouble: DictationTrouble | null) => void
}

export interface DictateHandle {
  /** Stops the dictation and runs `then` once its last words are in the field; `false` — nothing goes on, `then` is not run. */
  finish: (then: () => void) => boolean
}

const RECOGNIZER = typeof window === 'undefined' ? null : speechRecognitionOf(window)

/** Turns off the microphone pressed last: one field is dictated into at a time. */
let turnOff = () => {}

/** Whether nothing said is missing in the field, so what waited for the words may go. */
const heardWhole = (why: DictationProblem | Notice | null): boolean =>
  why === null || why === 'silence' || (typeof why === 'object' && ['dictation.limit', 'dictation.empty'].includes(why.code))

/**
 * The microphone of a chat field. With live dictation set (BTN-1532) the words come into the field as they are said, in
 * whatever language, until the second press. With a server of recordings (BTN-1391), and while the live one refuses, a
 * press records, the second one stops and the service transcribes the sound in whatever language it was spoken; the text
 * comes after the stop. Otherwise, and for a while after the model refused, it is the browser's recognition (BTN-1343):
 * what is heard goes into the field as it comes, in the browser's first language, and a second press, a pause or typing
 * stops it. Sending stops all three and waits for the last words. The key `dictate` (BTN-2370) is the same press. No
 * button where the page can do neither, or is not on HTTPS; no tip on a touch screen, where a refusal goes to
 * `onTrouble` (BTN-2372).
 */
export function DictateButton({ project, text, onText, sending, field: ownField, handle, onLate, yields = false, onTrouble }: Props) {
  const coarse = useCoarsePointer()
  const { state } = useLive()
  const [listening, setListening] = useState(false)
  const [problem, setProblem] = useState<DictationProblem | null>(null)
  const recognizer = useRef<SpeechRecognitionLike | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const field = useDictationField({
    text,
    onText,
    field: ownField ?? (() => button.current?.closest('form')?.querySelector<HTMLTextAreaElement>('.chat__text') ?? null),
    // Typing while the browser listens hands the field back to the keyboard.
    onEdit: () => recognizer.current?.abort(),
  })
  const hasLive = canDictateLive && state?.dictationLive === true
  const words = !hasLive || project === undefined ? [] : [projectName(state, project), state.projectKeys[project]].filter((word) => word != null)
  const live = useLiveDictation({ field, onText, sending, words })
  const recording = useRecording(field.final, sending, onLate)

  useEffect(() => {
    if (sending) recognizer.current?.abort()
  }, [sending])

  useEffect(() => () => recognizer.current?.abort(), [])

  const { phase, refusal } = recording
  const liveNow = live.phase === 'recording'
  const recordingNow = phase === 'recording' || liveNow
  const waiting = phase === 'transcribing' || live.phase === 'finishing'
  const active = listening || recordingNow || live.phase === 'opening'
  const going = active || waiting
  const shown = going ? null : (problem ?? refusal ?? live.refusal)
  // The live service refused while the person speaks: why the words stopped coming.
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

  const stop = () => {
    live.stop()
    recording.stop()
    recognizer.current?.stop()
  }
  /** What waits for the last words, and the draft it was asked in. */
  const waits = useRef<{ draft: Props['onText']; then: () => void } | null>(null)
  const latest = useRef({ going, stop })
  latest.current = { going, stop }
  const finish = (then: () => void) => {
    if (!latest.current.going) return false
    waits.current = { draft: onText, then }
    latest.current.stop()
    return true
  }
  useImperativeHandle(handle, () => ({ finish }))

  useEffect(() => {
    const asked = waits.current
    if (going || asked === null) return
    waits.current = null
    // Outside the effect: `then` may close a window and needs it gone before its next step.
    if (asked.draft === onText && !sending && heardWhole(shown)) queueMicrotask(asked.then)
  }, [going])

  const holdsForm = going && ownField === undefined
  useLayoutEffect(() => {
    const form = holdsForm ? button.current?.closest('form') : null
    if (!form) return
    // React hears the form at the page's root: nobody sends before this lets go.
    const hold = (event: SubmitEvent) => {
      if (!finish(() => form.isConnected && form.requestSubmit())) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    form.addEventListener('submit', hold)
    return () => form.removeEventListener('submit', hold)
  }, [holdsForm, onText])

  useEffect(() => {
    if (yields) latest.current.stop()
  }, [yields])

  const mine = useRef(() => latest.current.stop()).current
  const records = canRecord && state?.dictation === true
  const here = hasLive || records || RECOGNIZER !== null
  const disabled = (sending && !recordingNow) || waiting
  const press = () => {
    if (active) return stop()
    if (turnOff !== mine) turnOff()
    turnOff = mine
    start()
  }
  useWindowHotkey('dictate', button, here && !yields ? () => disabled || press() : null)
  const { current: keys, mac } = useHotkeyLayout()
  if (!here) return null

  function listen() {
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

  function start() {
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
    <Tipped inline align={ownField === undefined ? 'end' : 'start'} tip={waiting ? tip : toggleTip(tip, formatCombo(keys.dictate, mac))} off={coarse}>
      <button
        ref={button}
        type="button"
        className={['chat__icon', 'chat__dictate', ...modifiers.filter(Boolean)].join(' ')}
        aria-label={label}
        aria-pressed={active}
        aria-busy={waiting}
        disabled={disabled}
        onClick={press}
      >
        {waiting ? <span className="chat__dictate-spinner" aria-hidden="true" /> : <MicIcon />}
        {recordingNow && <span className="chat__dictate-clock">{clock}</span>}
      </button>
    </Tipped>
  )
}
