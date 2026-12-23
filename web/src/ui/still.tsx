import { isValidElement, memo, useRef, type ComponentType, type ReactNode } from 'react'

type Handler = (...args: unknown[]) => unknown

/**
 * A component of a long list that is drawn again only when its data changed (EKR-255): every state event renders the
 * whole page with new objects of the same content and new handlers. Plain data is compared by value, the rest by
 * identity. A handler (`on…`) is called as it was last given, so a new one is no change; its coming or going is.
 *
 * `moving` — the props whose picture changes with the time alone (a session's clock, its cache): drawn every time.
 * The component must not call `useLive`, which draws it on every state event anyway: `useLivePart`.
 */
export function still<P extends object>(Component: ComponentType<P>, moving: (props: P) => boolean = () => false): (props: P) => ReactNode {
  const Kept = memo(Component, (was, now) => !moving(now as P) && sameData({ ...was }, { ...now })) as unknown as ComponentType<P>
  return function Still(props: P) {
    const latest = useRef(props)
    latest.current = props
    const handlers = useRef(new Map<string, Handler>())
    const passed = Object.entries(props).map(([name, value]) => {
      if (typeof value !== 'function' || !/^on[A-Z]/.test(name)) return [name, value]
      const kept = handlers.current.get(name) ?? ((...args) => (latest.current as Record<string, Handler | null | undefined>)[name]?.(...args))
      handlers.current.set(name, kept)
      return [name, kept]
    })
    return <Kept {...(Object.fromEntries(passed) as P)} />
  }
}

/** Whether two values hold the same plain data: objects and arrays by value, anything else (a `Map`, an element) by identity. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((each, index) => sameData(each, b[index]))
  if (!isPlain(a) || !isPlain(b)) return false
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => Object.hasOwn(b, name) && sameData(a[name], b[name]))
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype && !isValidElement(value)
}
