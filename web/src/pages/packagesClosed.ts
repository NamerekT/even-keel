import { useState } from 'react'

const KEY = 'even-keel.chat.packagesClosed'
const KEEP = 200

/** The sessions whose "Project packages changed" banner was closed (BTN-2041), the latest last. */
export function parsePackagesClosed(text: string | null): string[] {
  try {
    const value: unknown = JSON.parse(text ?? '[]')
    return Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : []
  } catch {
    return []
  }
}

/** Closed for the rest of the session, the latest sessions only. */
export function closePackages(closed: readonly string[], sessionId: string): string[] {
  return [...closed.filter((id) => id !== sessionId), sessionId].slice(-KEEP)
}

/** Whether the banner is closed for the session, remembered in the browser, and the way to close it. */
export function usePackagesClosed(sessionId: string): [boolean, () => void] {
  const [closed, setClosed] = useState(read)
  const close = () => {
    const next = closePackages(read(), sessionId)
    setClosed(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {}
  }
  return [closed.includes(sessionId), close]
}

function read(): string[] {
  try {
    return parsePackagesClosed(localStorage.getItem(KEY))
  } catch {
    return []
  }
}
