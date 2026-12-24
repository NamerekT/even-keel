import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { LiveEvent } from '../../../src/dictation/live-model.js'
import { language } from '../i18n/index.js'
import { dictationWays, type LiveTalk } from '../live/dictation.js'
import { hearsLive, type Microphone } from '../live/microphone.js'
import { LiveText, liveOffUntil } from './liveText.js'
import { microphoneProblem, type MicrophoneProblem } from './recording.js'
import { restRecording } from './useRecording.js'

/** `opening` — the microphone is not heard yet; `finishing` — it is off, the last words are on the way. */
export type LivePhase = 'idle' | 'opening' | 'recording' | 'finishing'

const TICK_MS = 250

export const canDictateLive = typeof window !== 'undefined' && hearsLive(window)

/** Until when the other ways stand in after a refusal; shared by every chat field. */
let offUntil = 0

export const dictatesLiveNow = (): boolean => Date.now() >= offUntil

interface Options {
  text: string
  onText: (text: string) => void
  sending: boolean
  /** Names to expect: the project's. */
  words: string[]
  /** The microphone's button: its form is held until the last words are in, its field keeps the caret. */
  button: RefObject<HTMLElement | null>
}

interface LiveDictation {
  phase: LivePhase
  elapsed: number
  /** Why Google's models do not hear this one: its words come after the stop. */
  recorded: Notice | null
  refusal: Notice | MicrophoneProblem | null
  start(): void
  stop(): void
  /** Another way of dictation begins: the refusal is of the past. */
  forget(): void
}

interface Talk {
  said: LiveText
  /** What was written into the field and may not be drawn yet; anything else in it is the person's edit. */
  written: string[]
  /** The draft it was started in. */
  put: (text: string) => void
  microphone?: Microphone
  line?: LiveTalk
  stopping: boolean
  /** Its words come from LiteLLM, whose refusal is another thing than Google's. */
  recorded: boolean
  /** Sent while it went on: the form goes once the last words are in. */
  sends: HTMLFormElement | null
}

/** The chat microphone's live dictation (BTN-1532): words go into the field as they are said, one press on, one off. */
export function useLiveDictation({ text, onText, sending, words, button }: Options): LiveDictation {
  const [phase, setPhase] = useState<LivePhase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [recorded, setRecorded] = useState<Notice | null>(null)
  const [refusal, setRefusal] = useState<LiveDictation['refusal']>(null)
  const [toSend, setToSend] = useState<HTMLFormElement | null>(null)
  const talk = useRef<Talk | null>(null)
  const tick = useRef<ReturnType<typeof setInterval>>(undefined)
  /** Where the caret goes once the text written is drawn; `end` — it stood there and goes on with the words. */
  const caret = useRef<[number, number] | 'end' | null>(null)

  const field = () => button.current?.closest('form')?.querySelector<HTMLTextAreaElement>('.chat__text') ?? null

  const write = (now: Talk, value: string) => {
    if (value === now.written.at(-1)) return
    now.written.push(value)
    if (caret.current === null) {
      const box = field()
      caret.current = box !== null && document.activeElement === box && box.selectionStart < box.value.length ? [box.selectionStart, box.selectionEnd] : 'end'
    }
    now.put(value)
  }

  /** Off the page's hands at once: nothing it says later is written. */
  const drop = () => {
    const now = talk.current
    talk.current = null
    clearInterval(tick.current)
    now?.line?.close()
    void now?.microphone?.stop()
  }

  const over = (now: Talk, why: LiveDictation['refusal']) => {
    if (talk.current !== now) return
    drop()
    setPhase('idle')
    setRefusal(why)
    // Words may be missing after a refusal: what is in the field is the person's to look at first.
    const whole = why === null || (typeof why === 'object' && why.code === 'dictation.limit')
    if (now.sends !== null && whole) setToSend(now.sends)
  }

  const hear = (now: Talk, event: Exclude<LiveEvent, { type: 'start' }>) => {
    if (talk.current !== now) return
    if (event.type === 'interim') write(now, now.said.interim(event.text))
    else if (event.type === 'final') write(now, now.said.final(event.text))
    else if (event.type === 'stopped') void silence(now)
    else {
      const { notice } = event
      if (notice !== undefined && now.recorded) restRecording(notice.code)
      else if (notice !== undefined) offUntil = liveOffUntil(notice.code, Date.now()) ?? offUntil
      if (event.type === 'end') return over(now, notice ?? null)
      now.recorded = true
      setRecorded(event.notice)
    }
  }

  /** The microphone goes off, the last words are waited for. */
  const silence = async (now: Talk) => {
    now.stopping = true
    clearInterval(tick.current)
    setPhase('finishing')
    await now.microphone!.stop()
  }

  const stop = async (now: Talk | null) => {
    if (now === null || now.stopping) return
    if (now.line === undefined) return over(now, null)
    await silence(now)
    now.line.stop()
  }

  const open = async (now: Talk) => {
    const early: Uint8Array<ArrayBuffer>[] = []
    let microphone: Microphone
    try {
      microphone = await dictationWays.microphone((sound) => (now.line === undefined ? void early.push(sound) : now.line.hear(sound)), () => void stop(now))
    } catch (error) {
      return over(now, microphoneProblem(error))
    }
    if (talk.current !== now) return void microphone.stop()
    now.microphone = microphone
    now.line = dictationWays.open({ words, languages: [language, ...navigator.languages], onEvent: (event) => hear(now, event) })
    for (const sound of early) now.line.hear(sound)
    const began = Date.now()
    tick.current = setInterval(() => setElapsed(Date.now() - began), TICK_MS)
    setPhase('recording')
  }

  const start = () => {
    if (talk.current !== null) return
    const now: Talk = { said: new LiveText(text), written: [text], put: onText, stopping: false, recorded: false, sends: null }
    talk.current = now
    setRefusal(null)
    setRecorded(null)
    setElapsed(0)
    setPhase('opening')
    void open(now)
  }

  // Before the next event of the stream could take the field's old text for an edit.
  useLayoutEffect(() => {
    const place = caret.current
    const box = place === null ? null : field()
    caret.current = null
    if (box !== null && place === 'end') {
      if (document.activeElement === box) box.setSelectionRange(text.length, text.length)
      box.scrollTop = box.scrollHeight
    } else if (box !== null) box.setSelectionRange(...(place as [number, number]))
    const now = talk.current
    if (now === null) return
    const at = now.written.lastIndexOf(text)
    if (at === -1) {
      now.said.edited(text)
      now.written = [text]
    } else now.written = now.written.slice(at)
  }, [text])

  // Another draft came under the button, or the message goes some other way than the form: the words have no field.
  useLayoutEffect(() => {
    if (talk.current === null || (talk.current.put === onText && !sending)) return
    drop()
    setPhase('idle')
  }, [onText, sending])

  useEffect(() => drop, [])

  const going = phase !== 'idle'
  useLayoutEffect(() => {
    const form = going ? button.current?.closest('form') : null
    if (!form) return
    // React hears the form at the page's root: nobody sends before this lets go.
    const hold = (event: SubmitEvent) => {
      if (talk.current === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      talk.current.sends = form
      void stop(talk.current)
    }
    form.addEventListener('submit', hold)
    return () => form.removeEventListener('submit', hold)
  }, [going])

  useEffect(() => {
    if (toSend === null) return
    setToSend(null)
    if (toSend.isConnected) toSend.requestSubmit()
  }, [toSend])

  const forget = () => {
    setRefusal(null)
    setRecorded(null)
  }

  return { phase, elapsed, recorded, refusal, start, stop: () => void stop(talk.current), forget }
}
