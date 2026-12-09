import { useEffect, useReducer, useRef, useState } from 'react'
import { OPTIMISTIC_LIMIT_MS, OptimisticValues } from './optimistic.js'

export interface Optimistic<T> {
  /** What the control shows: the person's last choice while it is held, else `saved`. */
  shown: (key: string, saved: T) => T
  /** The key's command is in flight or its value has not come in the state yet: `aria-busy` on that control alone. */
  busy: (key: string) => boolean
  set: (key: string, value: T) => void
}

/**
 * Controls that write at once, such as the switches and checkboxes of a settings table (BTN-2061): `saved` is the
 * state's value of every key, `send` the command of one key (`useCommand().send`, true when it went through). Never
 * disable a control on `useCommand().sending` instead: the press would lock every field and show the old value.
 */
export function useOptimistic<T>(
  saved: Readonly<Record<string, T>>,
  send: (key: string, value: T) => Promise<boolean>,
  same: (a: T, b: T) => boolean = Object.is,
  limitMs = OPTIMISTIC_LIMIT_MS,
): Optimistic<T> {
  const [, render] = useReducer((count: number) => count + 1, 0)
  const latest = useRef(send)
  latest.current = send
  const [values] = useState(() => new OptimisticValues<T>({ send: (key, value) => latest.current(key, value), same, limitMs, changed: render }))
  useEffect(() => {
    for (const [key, value] of Object.entries(saved)) values.seen(key, value)
  })
  return { shown: (key, value) => values.shown(key, value), busy: (key) => values.busy(key), set: (key, value) => values.set(key, value) }
}
