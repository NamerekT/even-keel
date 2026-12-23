import { memo, useMemo, useRef } from 'react'
import Markdown, { type Components } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import type { ConfigView, EvenKeelState } from '../../../src/state.js'
import { isTaskId } from '../../../src/stats/model.js'
import type { TaskCard as Card } from '../../../src/tracker/card.js'
import type { TaskStatus } from '../../../src/tracker/model.js'
import { CodeBlock } from '../ui/CodeBlock.js'
import { CardPicture } from './CardPicture.js'
import { remarkTaskRefs, taskRefParts } from './cardTaskRefs.js'
import type { PictureSides } from './pictureSizes.js'
import '../ui/markdown.css'

export function StatusPill({ status }: { status: TaskStatus }) {
  return (
    <span className={`task-card__status task-card__status--${status.category}`}>
      <span className="task-card__dot" />
      {status.name}
    </span>
  )
}

type PrefixSource = Pick<EvenKeelState, 'taskPrefixes' | 'formerPrefixes'> & { config: Pick<ConfigView, 'feeds'> }

/** The prefixes of the keys a card opens by: the projects', their feeds' and those of trackers a project left. */
export function prefixesOf(state: PrefixSource | null): string[] {
  const prefixes = new Set([...Object.values(state?.taskPrefixes ?? {}), ...(state?.formerPrefixes ?? [])])
  for (const feeds of Object.values(state?.config.feeds ?? {})) {
    for (const feed of feeds) prefixes.add(feed.prefix ?? feed.key)
  }
  return [...prefixes].sort()
}

/** The card's files the service gives, by address, each with its size when the tracker knows it. */
type LocalFiles = [url: string, size: PictureSides | null][]

const localFilesOf = (attachments: Card['attachments']): LocalFiles =>
  attachments
    .filter((file) => file.url.startsWith('/api/tasks/'))
    .map(({ url, width, height }) => [url, width === undefined || height === undefined ? null : { width, height }])

/**
 * `cardMarkdown` kept across renders while the prefixes and the card's files stay the same. Its renderers are the
 * element types react-markdown builds with: new ones on every state event remount each picture, and Safari on an
 * iPhone shows the gap of a reloading `<img>` (BTN-1900). `onOpen` is read at the click, so a new one is no change.
 */
export function useCardMarkdown(state: PrefixSource | null, onOpen: (task: string) => void, attachments: Card['attachments']) {
  const open = useRef(onOpen)
  open.current = onOpen
  const prefixes = prefixesOf(state).join('\n')
  const files = JSON.stringify(localFilesOf(attachments))
  return useMemo(
    () => markdownOf(new Set(prefixes.split('\n').filter(Boolean)), new Map(JSON.parse(files) as LocalFiles), (task) => open.current(task)),
    [prefixes, files],
  )
}

export function cardMarkdown(state: PrefixSource | null, onOpen: (task: string) => void, attachments: Card['attachments']) {
  return markdownOf(new Set(prefixesOf(state)), new Map(localFilesOf(attachments)), onOpen)
}

function markdownOf(prefixes: Set<string>, localFiles: Map<string, PictureSides | null>, onOpen: (task: string) => void) {
  const reference = (id: string, key?: number) => <button key={key} type="button" className="task-card__inline-ref" onClick={() => onOpen(id)}>{id}</button>
  const components: Components = {
    a: ({ href, children }) => {
      if (typeof children === 'string' && isTaskId(children) && !/^https?:/i.test(href ?? '')) {
        return reference(children)
      }
      if (href !== undefined && (/^(https?|mailto):/i.test(href) || localFiles.has(href))) {
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        )
      }
      return <span>{children}</span>
    },
    img: ({ src, alt }) => typeof src === 'string' && localFiles.has(src)
      ? <CardPicture src={src} alt={alt ?? ''} size={localFiles.get(src) ?? undefined} />
      : (alt ? <span className="markdown__image">[{alt}]</span> : null),
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  }
  // Parsed once per text: the card renders again on every state event (EKR-255).
  const Text = memo(({ text }: { text: string }) => (
    <div className="markdown task-card__markdown">
      <Markdown remarkPlugins={[remarkGfm, [remarkTaskRefs, prefixes]]} rehypePlugins={[rehypeRaw, rehypeSanitize]} components={components}>{text}</Markdown>
    </div>
  ))
  return {
    render: (text: string) => <Text text={text} />,
    plain: (text: string) => taskRefParts(text, prefixes).map((part, i) => part.type === 'link' ? reference(part.url, i) : part.value),
  }
}
