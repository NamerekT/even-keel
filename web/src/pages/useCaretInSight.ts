import { useLayoutEffect, type RefObject } from 'react'

const SLACK_PX = 2

/**
 * A focused field scrolled to its end, the caret there too, stays at it as it gets lower: on a phone the tap puts the caret at the end of the
 * draft, then the keyboard comes up and takes a part of the field's height, and the browser keeps the old scroll.
 */
export function useCaretInSight(ref: RefObject<HTMLTextAreaElement | null>) {
  useLayoutEffect(() => {
    const field = ref.current
    if (field === null) return
    let height = field.clientHeight
    const observer = new ResizeObserver(() => {
      const before = height
      height = field.clientHeight
      if (height >= before || document.activeElement !== field || field.selectionEnd < field.value.length) return
      if (field.scrollTop + before >= field.scrollHeight - SLACK_PX) field.scrollTop = field.scrollHeight - height
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [ref])
}
