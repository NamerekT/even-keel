/** Reads an address as a session or a person writes it; the page's client reads it too, so nothing of Node here. */
export function readAddress(raw: string): { url: string } | { wrong: 'empty' | 'unreadable' | { scheme: string } } {
  const text = raw.trim()
  if (text === '') return { wrong: 'empty' }
  if (text === 'about:blank') return { url: text }
  const known = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|data|javascript|file|blob|chrome|view-source|mailto):/i.test(text)
  let url: URL
  try {
    url = new URL(known ? text : `http://${text}`)
  } catch {
    return { wrong: 'unreadable' }
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? { url: url.href } : { wrong: { scheme: url.protocol } }
}
