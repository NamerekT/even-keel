import { useRef, type ReactNode, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { CheckIcon, CopyIcon } from './icons.js'
import { Tipped } from './Tipped.js'
import { canCopy, useCopied } from './useCopied.js'
import './codeBlock.css'

/** How long the check stays after a copy; a press on it copies again and starts this anew. */
export const COPIED_MS = 10_000

interface CodeBlockProps {
  children?: ReactNode
  /** What the button copies, when the block shows more than the text (a read's line numbers, BTN-2079). */
  copy?: string
  copiedMs?: number
  className?: string
  textRef?: RefObject<HTMLPreElement | null>
}

/**
 * A fenced code block of rendered markdown (the `pre` of `react-markdown`) with a copy button in its top right corner:
 * shown on hover where the pointer hovers, always on a touch screen, and while the check is up.
 * Plain HTTP from another host has no clipboard: there the block has no button, as `CommandBlock`.
 */
export function CodeBlock({ children, copy: copyText, copiedMs = COPIED_MS, className = '', textRef }: CodeBlockProps) {
  const own = useRef<HTMLPreElement>(null)
  const text = textRef ?? own
  const { copied, press: write } = useCopied(copiedMs)
  const clipboard = canCopy()
  const press = () => write((copyText ?? text.current?.textContent ?? '').replace(/\n+$/, ''))
  const label = copied ? t.common.commandCopied : t.common.copyCode
  return (
    <div className={`ui-code${copied ? ' ui-code--copied' : ''} ${className}`}>
      <pre ref={text} className={clipboard ? 'ui-code__text ui-code__text--copy' : 'ui-code__text'}>
        {children}
      </pre>
      {clipboard && (
        <Tipped tip={label} className="ui-code__copy">
          <button type="button" className="ui-code__button" aria-label={label} onClick={press}>
            {copied ? <CheckIcon /> : <CopyIcon />}
          </button>
        </Tipped>
      )}
    </div>
  )
}
