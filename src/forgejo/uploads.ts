/** A link to an attachment of the server in a text, as it stands there. */
export interface ForgejoUpload {
  uuid: string
  link: string
  /** The Markdown link's text; empty — none. */
  name: string
}

const LINKS = /[^\s()<>"'[\]=]*\/attachments\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?![\w-])/gi
// The page writes `/attachments/<uuid>`; the same file is served under its repository too.
const PATH = /^(?:\/[^/]+\/[^/]+(?:\/(?:issues|releases))?)?\/attachments\/[^/]+$/

/**
 * The attachments a text links to on the server `web`, each address once, the longest first: a relative address is a
 * part of the full one, and the import replaces them one after another.
 */
export function uploadsIn(text: string, web: string): ForgejoUpload[] {
  const base = new URL(web)
  const prefix = base.pathname.replace(/\/$/, '')
  const found = new Map<string, ForgejoUpload>()
  for (const match of text.matchAll(LINKS)) {
    const link = match[0]
    let path = link
    if (!link.startsWith('/')) {
      const url = URL.canParse(link) ? new URL(link) : null
      if (url === null || url.host !== base.host) continue
      path = url.pathname
    }
    if (prefix !== '' && path.startsWith(`${prefix}/`)) path = path.slice(prefix.length)
    if (!PATH.test(path)) continue
    const name = /\[([^\]]*)\]\($/.exec(text.slice(0, match.index))?.[1]?.trim() ?? ''
    const known = found.get(link)
    if (known === undefined) found.set(link, { uuid: match[1]!.toLowerCase(), link, name })
    else if (known.name === '') known.name = name
  }
  return [...found.values()].sort((a, b) => b.link.length - a.link.length)
}
