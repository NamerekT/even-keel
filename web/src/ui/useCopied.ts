import { useEffect, useState } from 'react'

/** Plain HTTP from another host has no clipboard: there a copy button is left out. */
export const canCopy = (): boolean => typeof navigator !== 'undefined' && navigator.clipboard !== undefined

/**
 * A copy button's state: `press` writes the text and raises `copied` for `ms`; a press while it is up copies again and
 * starts the time anew.
 */
export function useCopied(ms: number): { copied: boolean; press: (text: string) => void } {
  // The number of the copy whose check is up, 0 for none: a new copy is a new number, so its timer starts anew.
  const [copy, setCopy] = useState(0)
  useEffect(() => {
    if (copy === 0) return
    const timer = window.setTimeout(() => setCopy(0), ms)
    return () => window.clearTimeout(timer)
  }, [copy, ms])
  const press = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => setCopy((last) => last + 1),
      () => undefined,
    )
  }
  return { copied: copy !== 0, press }
}
