import { useContext } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkTaskRefs } from '../pages/cardTaskRefs.js'
import { CodeBlock } from './CodeBlock.js'
import { SessionLink, TaskRefsContext, useTaskRefs } from './taskRefs.js'
import './markdown.css'

const PARTS: Components = {
  a: SessionLink,
  img: ({ alt }) => (alt ? <span className="markdown__image">[{alt}]</span> : null),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

/**
 * Markdown a session wrote: only web and mail links open, pictures stay their alt text. In a chat's feed the keys of
 * tasks Even Keel knows open their cards (`TaskRefsContext`, BTN-2027).
 */
export function SessionMarkdown({ text }: { text: string }) {
  return useContext(TaskRefsContext) === null ? <Plain text={text} /> : <WithRefs text={text} />
}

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

function Plain({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={PARTS}>
        {text}
      </Markdown>
    </div>
  )
}

function WithRefs({ text }: { text: string }) {
  const refs = useTaskRefs(text)!
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm, [remarkTaskRefs, refs.prefixes, { code: true }]]} components={PARTS}>
        {text}
      </Markdown>
    </div>
  )
}
