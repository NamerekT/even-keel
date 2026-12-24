import { useEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { language } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { base64Of, fallbackUntil, MAX_RECORDING_MS, microphoneProblem, recorderOf, recordingType, type MicrophoneProblem } from './recording.js'

export type RecordingPhase = 'idle' | 'recording' | 'transcribing'

const RECORDER = typeof window === 'undefined' ? null : recorderOf(window)
const TICK_MS = 250

/** Until when the browser's recognition stands in for the model after a refusal; shared by every chat field. */
let browserUntil = 0

/** Whether a press records for the service now: it transcribes, the browser records, and no refusal holds it back. */
export const recordsNow = (dictation: boolean): boolean => dictation && RECORDER !== null && Date.now() >= browserUntil

/** The service's model refused: the browser stands in for a while. */
export const restRecording = (code: string): void => {
  browserUntil = fallbackUntil(code, Date.now()) ?? browserUntil
}

export const canRecord = RECORDER !== null

interface Recording {
  phase: RecordingPhase
  elapsed: number
  /** The service's refusal of the last recording, or the microphone's own problem. */
  refusal: Notice | MicrophoneProblem | null
  start(): void
  stop(): void
  /** Another way of dictation begins: the refusal is of the past. */
  forget(): void
}

/**
 * The chat microphone's recording for the service (BTN-1391): a press records, the second one (or two minutes, or
 * sending) stops and sends the sound to `dictation/transcribe`; the text comes once, after the stop. The interface's
 * and the browser's languages go with it as the model's hint (BTN-1905): the browser's are the speaker's, the page's
 * may be the hub's.
 * `late` takes the words of a recording whose field went away; without it they are dropped.
 */
export function useRecording(write: (said: string) => void, sending: boolean, late?: (said: string) => void): Recording {
  const { query } = useLive()
  const [phase, setPhase] = useState<RecordingPhase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [refusal, setRefusal] = useState<Recording['refusal']>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const keep = useRef(true)
  const said = useRef(write)
  said.current = write
  const lateRef = useRef(late)
  lateRef.current = late
  /** The start still waiting for the microphone; a stop calls it off. */
  const asked = useRef<object | null>(null)

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
    else if (asked.current !== null) {
      asked.current = null
      setPhase('idle')
    }
  }

  useEffect(() => {
    if (sending) stop()
  }, [sending])

  // A field that goes away stops its recording, whose text then has only `late` to go to. Set again on mount: React's
  // strict mode runs the cleanup once before the field is really gone.
  useEffect(() => {
    keep.current = true
    return () => {
      keep.current = false
      stop()
    }
  }, [])

  const transcribe = async (blob: Blob, ms: number) => {
    setPhase('transcribing')
    try {
      const languages = [language, ...navigator.languages]
      const answer = await query<{ text: string }>('dictation/transcribe', { audio: await base64Of(blob), type: blob.type, languages, ms })
      if (answer.text !== '') (keep.current ? said.current : lateRef.current)?.(answer.text)
    } catch (reason) {
      const notice = noticeOf(reason)
      restRecording(notice.code)
      if (keep.current) setRefusal(notice)
    } finally {
      if (keep.current) setPhase('idle')
    }
  }

  const start = async () => {
    if (RECORDER === null) return
    setRefusal(null)
    setPhase('recording')
    setElapsed(0)
    const turn = (asked.current = {})
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      if (asked.current !== turn) return
      asked.current = null
      setPhase('idle')
      setRefusal(microphoneProblem(error))
      return
    }
    if (asked.current !== turn) {
      for (const track of stream.getTracks()) track.stop()
      return
    }
    asked.current = null
    const type = recordingType((each) => RECORDER.isTypeSupported(each))
    const next = new RECORDER(stream, type === '' ? undefined : { mimeType: type })
    const chunks: Blob[] = []
    const began = Date.now()
    const tick = setInterval(() => {
      const ms = Date.now() - began
      setElapsed(ms)
      if (ms >= MAX_RECORDING_MS) stop()
    }, TICK_MS)
    next.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    next.onstop = () => {
      clearInterval(tick)
      for (const track of stream.getTracks()) track.stop()
      if (recorder.current === next) recorder.current = null
      if (!keep.current && lateRef.current === undefined) return
      const blob = new Blob(chunks, { type: next.mimeType || type || chunks[0]?.type || '' })
      if (blob.size === 0) {
        setPhase('idle')
        return
      }
      void transcribe(blob, Date.now() - began)
    }
    recorder.current = next
    try {
      next.start()
    } catch {
      clearInterval(tick)
      for (const track of stream.getTracks()) track.stop()
      recorder.current = null
      setPhase('idle')
      setRefusal('failed')
    }
  }

  return { phase, elapsed, refusal, start: () => void start(), stop, forget: () => setRefusal(null) }
}
