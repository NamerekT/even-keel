import { useEffect, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react'
import { t } from '../i18n/index.js'
import { CheckIcon, CopyIcon } from './icons.js'
import { Tipped } from './Tipped.js'
import { Fold } from './Fold.js'
import './blocks.css'

/** The shared blocks of `docs/design.md`, "Blocks": a page is built of these before it gets classes of its own. */

const join = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

/** A title of plain text is centred by its capitals; one built of parts (an icon and a name) puts the class on its own text. */
const capText = (title: ReactNode) => typeof title === 'string' && 'cap-text'

interface PageHeadProps {
  title: ReactNode
  /** The help tip next to the title. */
  help?: ReactNode
  /** Filters and the like, after the title on its line. */
  children?: ReactNode
  /** The page's actions, at the right. */
  actions?: ReactNode
  className?: string
}

/** The title row of a page: the 22 px title, its help, what goes with it, and the actions at the right. */
export function PageHead({ title, help, children, actions, className }: PageHeadProps) {
  return (
    <header className={join('ui-page-head', className)}>
      <h1 className={join('page__title', capText(title))}>{title}</h1>
      {help}
      {children}
      {actions !== undefined && <div className="ui-page-head__actions">{actions}</div>}
    </header>
  )
}

interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode
  /** The title's id; the card is then labelled by it. */
  titleId?: string
  /** What stands right after the title. */
  beside?: ReactNode
  actions?: ReactNode
  ref?: Ref<HTMLElement>
  children: ReactNode
}

/** A group of content: a box with its 16 px title and the actions at the right of the title's line. */
export function Card({ title, titleId, beside, actions, className, children, ...rest }: CardProps) {
  return (
    <section className={join('ui-card', className)} aria-labelledby={title === undefined ? undefined : titleId} {...rest}>
      {title !== undefined && <CardHead title={title} id={titleId} actions={actions}>{beside}</CardHead>}
      {children}
    </section>
  )
}

interface CardHeadProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode
  id?: string
  /** A count or a note next to the title. */
  children?: ReactNode
  actions?: ReactNode
}

/** The head of a `Card`, for a card that builds its own (one that folds). */
export function CardHead({ title, id, children, actions, className, ...rest }: CardHeadProps) {
  return (
    <header className={join('ui-card__head', className)} {...rest}>
      <h2 id={id} className={join('ui-card__title', capText(title))}>
        {title}
      </h2>
      {children}
      {actions !== undefined && <div className="ui-card__actions">{actions}</div>}
    </header>
  )
}

/** An 11 px uppercase label that splits one card into parts; never a card's title. */
export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={join('ui-label', className)}>{children}</h3>
}

export function TileGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={join('ui-tiles', className)}>{children}</div>
}

/** One number and what it is; `children` go under the note. */
export function Tile({ label, value, note, children }: { label: ReactNode; value: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ui-tile">
      <span className="ui-tile__label">{label}</span>
      <span className="ui-tile__value">{value}</span>
      {note !== undefined && <span className="ui-tile__aside">{note}</span>}
      {children}
    </div>
  )
}

export function FactList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={join('ui-facts', className)}>{children}</dl>
}

/** `warn` and `danger` frame the box in the waiting and error lamps' colours. */
export type FactTone = 'ok' | 'warn' | 'danger'

interface FactProps {
  label: ReactNode
  /** The value: one `<dd>` or more. */
  children: ReactNode
  tone?: FactTone
  /** Across the whole row of facts. */
  wide?: boolean
  className?: string
}

/** A small box with an uppercase label over its value, inside a `FactList`. */
export function Fact({ label, children, tone = 'ok', wide = false, className }: FactProps) {
  return (
    <div className={join('ui-fact', wide && 'ui-fact--wide', tone !== 'ok' && `ui-fact--${tone}`, className)}>
      <dt>{label}</dt>
      {children}
    </div>
  )
}

export type BandTone = 'note' | 'warn' | 'error'

/**
 * A compact warning summary; its action stays reachable while the list is folded. Several summaries stand apart, a
 * short line between them, never glued (BTN-1374).
 */
export function FoldBand({ title, summary, action, children }: { title: string; summary: string | readonly string[]; action?: ReactNode; children: ReactNode }) {
  const parts = typeof summary === 'string' ? [summary] : summary
  return (
    <Fold className="ui-fold-band" summaryClassName="ui-fold-band__toggle"
      summary={<><strong>{title}</strong><span className="ui-fold-band__summary">{parts.map((part) => <span key={part} className="ui-fold-band__part">{part}</span>)}</span></>}
      header={(toggle) => <Band tone="warn" action={action}>{toggle}</Band>}
    >
      <div className="ui-fold-band__content">{children}</div>
    </Fold>
  )
}

/** A warning or an error across a card or the page, its action at the right. */
export function Band({ tone, action, children, className }: { tone: BandTone; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={join('ui-band', `ui-band--${tone}`, className)}>
      <div className="ui-band__text">{children}</div>
      {action !== undefined && <div className="ui-band__action">{action}</div>}
    </div>
  )
}

const COPIED_MS = 2000

/**
 * A command for a person to run, apart from the text around it, with a copy button in its corner; `copyLabel` names
 * the button where the text is no command (a folder's path).
 * Plain HTTP from another host has no clipboard: there the block is only selectable text.
 */
export function CommandBlock({ command, className, copyLabel = t.common.copyCommand }: { command: string; className?: string; copyLabel?: string }) {
  const [copied, setCopied] = useState(false)
  const canCopy = typeof navigator !== 'undefined' && navigator.clipboard !== undefined

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = () => {
    navigator.clipboard.writeText(command).then(
      () => setCopied(true),
      () => undefined,
    )
  }
  const label = copied ? t.common.commandCopied : copyLabel
  return (
    <div className={join('ui-command', canCopy && 'ui-command--copy', className)}>
      <pre className="ui-command__text">
        <code>{command}</code>
      </pre>
      {canCopy && (
        <Tipped tip={label} className="ui-command__copy">
          <button type="button" className="icon-button" aria-label={label} onClick={copy}>
            {copied ? <CheckIcon /> : <CopyIcon />}
          </button>
        </Tipped>
      )}
    </div>
  )
}

/** What is missing, and the button that adds it. */
export function EmptyState({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={join('ui-empty', className)}>
      <p className="ui-empty__text">{children}</p>
      {action}
    </div>
  )
}
