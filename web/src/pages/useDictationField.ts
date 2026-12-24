import { useEffect, useLayoutEffect, useRef } from 'react'
import { revealCaret } from './caretScroll.js'
import { placeAt } from './dictation.js'
import { LiveText, type Span } from './liveText.js'

interface Options {
  text: string
  /** Writes the field's text; another function is another draft in the same field. */
  onText: (text: string) => void
  field: () => HTMLTextAreaElement | null
  /** The text is not what the dictation wrote: the person changed it, or another draft came. */
  onEdit?: () => void
}

export interface DictationField {
  /** The microphone was pressed: the words will go where the caret is now, over what is selected. */
  begin(): void
  /** What is said is not settled yet: the next call replaces it. */
  interim(said: string): void
  /** It is settled: the next words go after it. */
  final(said: string): void
}

/**
 * The field a dictation writes into, the same for every way of it (BTN-2371): the words go at the caret, which goes on
 * with them until the person puts it elsewhere. A field that never had a caret (a draft just restored) is written at its
 * end: the browser tells 0 for it.
 */
export function useDictationField({ text, onText, field, onEdit }: Options): DictationField {
  const said = useRef<LiveText | null>(null)
  /** What was written into the field and may not be drawn yet; anything else in it is the person's edit. */
  const written = useRef<string[]>([])
  /** Where the caret goes once the text written is drawn. */
  const caret = useRef<Span | null>(null)
  /** The field's scroll before that: Safari loses it with the caret when a text is written. */
  const scroll = useRef(0)
  const placed = useRef(false)
  const draft = useRef(onText)

  useEffect(() => {
    const focused = () => {
      if (document.activeElement !== null && document.activeElement === field()) placed.current = true
    }
    focused()
    document.addEventListener('focusin', focused)
    return () => document.removeEventListener('focusin', focused)
  }, [])

  const begin = () => {
    const box = field()
    if (box !== null && !placed.current) box.setSelectionRange(text.length, text.length)
    said.current = new LiveText(placeAt(text, box?.selectionStart ?? text.length, box?.selectionEnd ?? text.length))
    written.current = [text]
    caret.current = null
  }

  const write = (say: (now: LiveText) => string) => {
    const now = said.current
    if (now === null) return
    const move = now.mover()
    const value = say(now)
    if (value === written.current.at(-1)) return
    written.current.push(value)
    const box = field()
    if (box !== null) {
      if (caret.current === null) scroll.current = box.scrollTop
      caret.current = move(caret.current ?? [box.selectionStart, box.selectionEnd])
    }
    draft.current(value)
  }

  // Before the next event of a stream could take the field's old text for an edit.
  useLayoutEffect(() => {
    const now = said.current
    const place = caret.current
    caret.current = null
    if (draft.current !== onText) {
      draft.current = onText
      if (now === null) return
      said.current = new LiveText(placeAt(text, text.length, text.length))
      written.current = [text]
      onEdit?.()
      return
    }
    if (now === null) return
    const box = field()
    const at = written.current.lastIndexOf(text)
    if (at === -1) {
      now.edited(text, box !== null && document.activeElement === box ? box.selectionEnd : undefined)
      written.current = [text]
      onEdit?.()
      return
    }
    written.current = written.current.slice(at)
    if (place === null || box === null) return
    box.setSelectionRange(...place)
    box.scrollTop = scroll.current
    if (place[0] === now.end && place[1] === now.end) revealCaret(box)
  }, [text, onText])

  return { begin, interim: (words) => write((now) => now.interim(words)), final: (words) => write((now) => now.final(words)) }
}
