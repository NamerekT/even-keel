import { useEffect, useState, type MouseEvent } from 'react'
import { t } from '../i18n/index.js'
import { pageDownloads } from './downloads.js'
import { FileLine, FileTile } from './Thumbs.js'
import './share.css'

/** How long "Already downloading" stays beside the link. */
const HELD_MS = 4_000

/** The press of a link to a file: one while the file is under way starts no second download (`downloads.ts`) and `already` says so. */
export function useDownload(name: string, url: string) {
  const [held, setHeld] = useState(0)

  useEffect(() => {
    if (held === 0) return
    const timer = setTimeout(() => setHeld(0), HELD_MS)
    return () => clearTimeout(timer)
  }, [held])

  const press = (event: MouseEvent<HTMLAnchorElement>) => {
    // The fake's files are `data:` addresses.
    if (!url.startsWith('/api/')) return
    const first = pageDownloads.first(url)
    if (first !== null) {
      event.currentTarget.href = first
      return
    }
    event.preventDefault()
    void pageDownloads.again(url).then((next) => {
      if (next === null) setHeld((presses) => presses + 1)
      else startDownload(next, name)
    })
  }

  const already = (
    <span className="share__held" role="status">
      {held > 0 && t.session.chat.share.already}
    </span>
  )
  return { press, already }
}

/** A file's tile as a link, downloaded by the browser itself. */
export function Download({ name, url }: { name: string; url: string }) {
  const { press, already } = useDownload(name, url)
  return <FileTile name={name} href={url} onClick={press}>{already}</FileTile>
}

/** The same link as one line. */
export function DownloadLine({ name, url }: { name: string; url: string }) {
  const { press, already } = useDownload(name, url)
  return (
    <span className="share__download">
      <a className="share__line" href={url} download={name} aria-label={t.session.chat.share.download(name)} onClick={press}>
        <FileLine name={name} />
      </a>
      {already}
    </span>
  )
}

function startDownload(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
}
