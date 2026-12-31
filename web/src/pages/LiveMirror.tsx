import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react'
import type { TabFrame } from '../../../src/browser/live.js'
import { t } from '../i18n/index.js'
import type { TabMirror } from '../live/tab.js'
import type { FromFrame, ToFrame } from '../mirror/messages.js'
import { framePage, FRAME_SANDBOX } from '../mirror/page.js'

/** A frame that has not started by then never will: a blocked script, a browser too old. */
const READY_MS = 10_000

/** What of the frame's words is not for the mirror itself. */
export type FrameSays = Exclude<FromFrame, { t: 'ready' | 'done' }>

export interface MirrorHandle {
  /** Resolves once it is on the screen, or cannot be. */
  draw(mirror: TabMirror): Promise<void>
  /** What only a picture shows of the page. */
  parts(frame: TabFrame): Promise<void>
  focus(): void
  blur(): void
}

interface Props {
  /** The page's own size, its CSS pixels, and how much smaller it is shown. */
  width: number
  height: number
  fit: number
  phone: boolean
  mac: boolean
  /** The combinations that are Even Keel's: the frame tells of them and the page does not hear them. */
  own: string[]
  onSay: (said: FrameSays) => void
  /** The page cannot be drawn here. */
  onFailed: () => void
  /** The frame was loaded once more and holds nothing: the page is wanted whole again. */
  onEmptied: () => void
  handle: Ref<MirrorHandle>
}

type Drawn = Extract<ToFrame, { n: number }>
type Undrawn<T> = T extends Drawn ? Omit<T, 'n'> : never

/** The page of a live tab drawn by the person's own browser (BTN-2369, `docs/browser/mirror.md`), in a frame with no origin that runs our script alone. */
export function LiveMirror({ width, height, fit, phone, mac, own, onSay, onFailed, onEmptied, handle }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const ready = useRef(false)
  const waiting = useRef<ToFrame[]>([])
  const undone = useRef(new Map<number, () => void>())
  const last = useRef(0)
  const opened = useRef('')
  const does = useRef({ onSay, onFailed, onEmptied })
  does.current = { onSay, onFailed, onEmptied }
  const keys = useRef(own)
  keys.current = own

  const post = (message: ToFrame) => {
    if (ready.current) frame.current?.contentWindow?.postMessage(message, '*')
    else waiting.current.push(message)
  }
  const drawn = (message: Undrawn<Drawn>) =>
    new Promise<void>((resolve) => {
      const n = ++last.current
      undone.current.set(n, resolve)
      post({ ...message, n } as Drawn)
    })

  useImperativeHandle(handle, () => ({
    draw: ({ head, body, assets }) => {
      const open: ToFrame = { t: 'open', assets, phone, mac }
      const key = JSON.stringify(open)
      if (key !== opened.current) post(open)
      opened.current = key
      return drawn({ t: 'batch', head, body })
    },
    parts: ({ info, jpeg }) => drawn({ t: 'parts', info, jpeg: jpeg as Uint8Array<ArrayBuffer> }),
    focus: () => frame.current?.focus({ preventScroll: true }),
    blur: () => frame.current?.blur(),
  }), [phone, mac])

  useEffect(() => {
    const settle = () => {
      for (const done of undone.current.values()) done()
      undone.current.clear()
    }
    const late = setTimeout(() => ready.current || does.current.onFailed(), READY_MS)
    const hear = ({ source, data }: MessageEvent<FromFrame>) => {
      if (source === null || source !== frame.current?.contentWindow) return
      if (data.t === 'done') {
        undone.current.get(data.n)?.()
        undone.current.delete(data.n)
        if (data.failed) does.current.onFailed()
      } else if (data.t !== 'ready') does.current.onSay(data)
      else if (ready.current) {
        opened.current = ''
        settle()
        post({ t: 'own', keys: keys.current })
        does.current.onEmptied()
      } else {
        ready.current = true
        post({ t: 'own', keys: keys.current })
        for (const message of waiting.current.splice(0)) post(message)
      }
    }
    addEventListener('message', hear)
    return () => {
      clearTimeout(late)
      removeEventListener('message', hear)
      settle()
    }
  }, [])

  // A frame not started yet gets them as it does.
  useEffect(() => {
    if (ready.current) post({ t: 'own', keys: keys.current })
  }, [own.join(' ')])

  return (
    <iframe
      ref={frame}
      className="live-picture__mirror"
      src={useMemo(() => framePage(location.origin), [])}
      sandbox={FRAME_SANDBOX}
      title={t.session.chat.live.mirror}
      style={{ width, height, ...(fit < 1 && { transform: `scale(${fit})` }) }}
    />
  )
}
