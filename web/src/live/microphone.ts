import { LIVE_RATE } from '../../../src/dictation/live-model.js'

/** `web/public/pcm-worklet.js`: its messages are the sound itself and these two words. */
const WORKLET = '/pcm-worklet.js'
type Said = ArrayBuffer | 'heard' | 'flushed'

/** From the person's leave to the first sound: longer is a microphone that gives none. */
const HEARD_MS = 5_000
const FLUSH_MS = 300

export interface Microphone {
  /** Gives the last piece of the sound, then lets the microphone go. */
  stop(): Promise<void>
}

interface Scope {
  isSecureContext?: boolean
  AudioContext?: unknown
  AudioWorkletNode?: unknown
  navigator?: { mediaDevices?: { getUserMedia?: unknown } }
}

/** Whether the browser gives the page its microphone's sound as it comes; not on a page over plain HTTP. */
export const hearsLive = (scope: Scope): boolean =>
  scope.isSecureContext === true && typeof scope.navigator?.mediaDevices?.getUserMedia === 'function' && typeof scope.AudioContext === 'function' && typeof scope.AudioWorkletNode === 'function'

/**
 * The microphone's sound as `pcm-worklet.js` cuts it. Called from the press itself: Safari starts an `AudioContext` of
 * a gesture only. Resolves once the sound really comes, so nothing said after it is lost; `lost` — it was unplugged.
 */
export async function openMicrophone(hear: (sound: Uint8Array<ArrayBuffer>) => void, lost: () => void): Promise<Microphone> {
  let audio = new AudioContext({ sampleRate: LIVE_RATE })
  let loaded = audio.audioWorklet.addModule(WORKLET)
  // Awaited below; a refusal of the microphone comes first and would leave this one unheard.
  loaded.catch(() => {})
  let stream: MediaStream | undefined
  const release = () => {
    for (const track of stream?.getTracks() ?? []) track.stop()
    if (audio.state !== 'closed') void audio.close().catch(() => {})
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
    let source: MediaStreamAudioSourceNode
    try {
      source = audio.createMediaStreamSource(stream)
    } catch {
      // Firefox takes a microphone only at the rate it runs at.
      void audio.close().catch(() => {})
      audio = new AudioContext()
      loaded = audio.audioWorklet.addModule(WORKLET)
      source = audio.createMediaStreamSource(stream)
    }
    await loaded
    const node = new AudioWorkletNode(audio, 'pcm', { numberOfOutputs: 1 })
    let flushed = () => {}
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the microphone gives no sound')), HEARD_MS)
      node.port.onmessage = ({ data }: MessageEvent<Said>) => {
        if (data === 'heard') {
          clearTimeout(timer)
          resolve()
        } else if (data === 'flushed') flushed()
        else hear(new Uint8Array(data))
      }
      // Its output is silence: a node that leads nowhere may never be run.
      source.connect(node).connect(audio.destination)
      void audio.resume().catch(() => {})
    })
    for (const track of stream.getTracks()) track.onended = lost
    return {
      stop: async () => {
        await new Promise<void>((resolve) => {
          flushed = resolve
          setTimeout(resolve, FLUSH_MS)
          node.port.postMessage('flush')
        })
        release()
      },
    }
  } catch (error) {
    release()
    throw error
  }
}
