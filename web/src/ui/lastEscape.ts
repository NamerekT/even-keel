import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Whether Escape was the last thing pressed. Chrome on Android gives the back gesture to the open modal `<dialog>` as
 * the same close request Escape makes, and the event does not say which it was: a request without Escape is the gesture
 * (BTN-2117).
 */
export function useLastEscape(): () => boolean {
  const escaped = useRef(false)
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      escaped.current = event.key === 'Escape'
    }
    const onPointer = () => {
      escaped.current = false
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])
  return useCallback(() => escaped.current, [])
}
