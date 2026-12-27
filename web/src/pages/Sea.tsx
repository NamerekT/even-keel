import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n/index.js'
import type { MemeSet } from '../ui/memes.js'
import { SEA_LEADING, seaColumns, type SeaLayout, seaLayout } from '../ui/seaLayout.js'
import { VOYAGE_WIDTH, voyageLayers } from '../ui/voyage.js'
import { RisingTale, type TaleLine } from './RisingTale.js'
import { useVoyage } from './useVoyage.js'
import './sea.css'

/** The pictures' inks from the back to the front. */
const LAYERS = ['deep', 'sky', 'water', 'boat'] as const

/**
 * The screen with no project picked: the sea across all the room there is, the boat in its middle, its lines over the mast
 * and, with no project, the buttons in the water (`children`).
 */
export function Sea({ read, cue, children }: { read: () => MemeSet; cue: string | undefined; children: ReactNode }) {
  const room = useRef<HTMLElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const tale = useRef<HTMLButtonElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  const waitUntil = useRef(0)
  const voyage = useVoyage({ room, project: null, read, cue, fades: true, waitUntil })
  const first = children !== null && children !== false
  const layout = useLayout({ room, picture, tale, foot }, first)
  const columns = layout?.columns ?? VOYAGE_WIDTH.start + 1
  const layers = voyageLayers(voyage.tick.sea, voyage.drive, voyage.tick.cloud, columns, { mast: (columns - 1) / 2, ...(layout && { rows: layout.rows }) })
  const { lines, counts } = story(voyage)
  const row = (layout?.size ?? 0) * SEA_LEADING

  return (
    <section className="page sea" ref={room} aria-label="Even Keel" data-first={first || undefined}>
      {layout && <div className="sea__tint" style={{ top: layout.line - row }} />}
      <div
        className="sea__picture"
        aria-hidden="true"
        ref={picture}
        style={layout ? ({ top: layout.top, fontSize: layout.size, '--line': `${(25 / layout.rows) * 100}%` } as CSSProperties) : undefined}
      >
        {LAYERS.map((ink) => (
          <pre key={ink} className={`sea__${ink}`}>
            {layers[ink]}
          </pre>
        ))}
      </div>
      <RisingTale
        lines={lines}
        counts={counts}
        leaving={voyage.leaving}
        waitUntil={waitUntil}
        title={t.home.another}
        left={layout?.taleLeft}
        top={layout?.taleTop}
        ref={tale}
        onPress={voyage.another}
      />
      {first && (
        <div className="sea__first" ref={foot} style={{ top: layout?.firstTop }}>
          {children}
        </div>
      )}
    </section>
  )
}

/** The voyage's words as the lines of a story and how far each is typed. */
function story({ chat, play, parts, shown, said }: ReturnType<typeof useVoyage>): { lines: TaleLine[]; counts: number[] } {
  if (chat) {
    return {
      lines: chat.map((line) => ('human' in line ? { text: `> ${line.human}`, voice: 'human' } : { text: `● ${line.agent}`, voice: 'agent' })),
      // A human's line comes whole, an agent's mark with its first letter.
      counts: chat.map((line, index) => {
        const count = said.said[index] ?? -1
        return count < 0 ? -1 : 'human' in line ? Infinity : count + 2
      }),
    }
  }
  if (play) {
    const counts = play.map((_, index) => said.said[index] ?? -1)
    return { lines: play.map((act, index) => ({ text: act.join(''), voice: 'meme', past: (counts[index + 1] ?? -1) >= 0 })), counts }
  }
  return { lines: [{ text: parts.join(''), voice: 'meme' }], counts: [shown] }
}

type Placed = SeaLayout & { columns: number; taleLeft: number }

interface Parts {
  room: RefObject<HTMLElement | null>
  picture: RefObject<HTMLDivElement | null>
  tale: RefObject<HTMLButtonElement | null>
  foot: RefObject<HTMLDivElement | null>
}

/** Where everything stands in the room; measured again when it, the line's place or the buttons change size. */
function useLayout({ room, picture, tale, foot }: Parts, first: boolean): Placed | null {
  const [layout, setLayout] = useState<Placed | null>(null)
  useLayoutEffect(() => {
    const box = room.current!
    const context = document.createElement('canvas').getContext('2d')
    const observer = new ResizeObserver(() => {
      const width = box.clientWidth
      const placed = seaLayout({ width, height: box.clientHeight, tale: tale.current!.offsetHeight, foot: foot.current?.offsetHeight ?? 0 })
      // A monospace letter is near 0.6 of its size, where it cannot be measured.
      let char = placed.size * 0.6
      if (context) {
        context.font = `${placed.size}px ${getComputedStyle(picture.current!).fontFamily}`
        char = context.measureText('M'.repeat(100)).width / 100 || char
      }
      setLayout({ ...placed, columns: seaColumns(width, char), taleLeft: Math.round((width - tale.current!.offsetWidth) / 2) })
    })
    for (const each of [box, tale.current, foot.current]) if (each) observer.observe(each)
    return () => observer.disconnect()
  }, [first])
  return layout
}
