import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import '../ui/fieldStrip.css'
import { firstFit } from '../ui/fieldStripFit.js'
import { Morph } from '../ui/Morph.js'
import { Tipped } from '../ui/Tipped.js'

export interface RunLine {
  kind: string
  /** The same said ever shorter: the strip shows the first that fits. */
  texts: string[]
  count: number | null
  tip: ReactNode
}

/** The chain's state under its buttons (BTN-1162), in the longest of its forms the strip has room for (BTN-2251). */
export function RunStrip({ line }: { line: RunLine }) {
  const { kind, texts, count, tip } = line
  const forms = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState<number | null>(null)
  const key = texts.join('\n')
  useLayoutEffect(() => {
    const box = forms.current?.parentElement
    if (forms.current === null || !box) return
    const spans = [...forms.current.children]
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(box)
      const room = box.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0)
      setFit(firstFit(room, spans.map((each) => each.getBoundingClientRect().width)))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    for (const each of spans) watch.observe(each)
    return () => watch.disconnect()
  }, [key])
  const shown = texts[Math.min(fit ?? 0, texts.length - 1)]!
  return (
    <Tipped tip={tip} off={tip === null} focusable={tip !== null} align="end" className={`chip chip--${kind} field-strip__line project__state`}>
      {/* Keyed anew once measured: the first form picked is no change to slide from. */}
      <Morph key={fit === null ? 'unmeasured' : 'measured'} id={`${shown}:${count ?? ''}`}>
        {shown}
        {count !== null && <span className="count-badge">{count}</span>}
      </Morph>
      <span ref={forms} className="field-strip__measure" aria-hidden="true">
        {texts.map((text) => (
          <span key={text} className="field-strip__measure">
            {text}
          </span>
        ))}
      </span>
    </Tipped>
  )
}
