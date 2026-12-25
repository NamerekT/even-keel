import { useContext } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkTaskRefs } from '../pages/cardTaskRefs.js'
import { CodeBlock } from './CodeBlock.js'
import { rehypeSourceLines } from './sourceLines.js'
import { SessionLink, TaskRefsContext, useTaskRefs } from './taskRefs.js'
import './markdown.css'

const PARTS: Components = {
  a: SessionLink,
  img: ({ alt }) => (alt ? <span className="markdown__image">[{alt}]</span> : null),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

/**
 * Markdown a session wrote: only web and mail links open, pictures stay their alt text. In a chat's feed the keys of
 * tasks Even Keel knows open their cards (`TaskRefsContext`, BTN-2027). `lines` — each block knows its lines in `text`
 * (`rehypeSourceLines`).
 */
export function SessionMarkdown({ text, lines = false }: { text: string; lines?: boolean }) {
  return useContext(TaskRefsContext) === null ? <Plain text={text} lines={lines} /> : <WithRefs text={text} lines={lines} />
}

const LINES = [rehypeSourceLines]

/** Nothing in it takes a press: it stands inside a button (`ChatFileTile`). */
const GLANCE_PARTS: Components = {
  a: ({ children }) => <span className="markdown__link">{children}</span>,
  img: ({ alt }) => (alt ? <span className="markdown__image">[{alt}]</span> : null),
}

/** The start of a markdown file as its tile shows it. */
export function MarkdownGlance({ text }: { text: string }) {
  return (
    <span className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={GLANCE_PARTS}>
        {text}
      </Markdown>
    </span>
  )
}

function Plain({ text, lines }: { text: string; lines: boolean }) {
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} {...(lines && { rehypePlugins: LINES })} components={PARTS}>
        {text}
      </Markdown>
    </div>
  )
}

function WithRefs({ text, lines }: { text: string; lines: boolean }) {
  const refs = useTaskRefs(text)!
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm, [remarkTaskRefs, refs.prefixes, { code: true }]]} {...(lines && { rehypePlugins: LINES })} components={PARTS}>
        {text}
      </Markdown>
    </div>
  )
}
