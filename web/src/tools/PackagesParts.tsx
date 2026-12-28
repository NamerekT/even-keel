import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { KeyView, PackageProblem, PackagesView, PackageView } from '../../../src/state.js'
import { formatAgo } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { BrowserPreviewTag } from '../pages/browserOffer.js'
import { HelpTip, Inherit, Switch } from '../pages/settingsParts.js'
import { Band } from '../ui/blocks.js'
import { FoldBody, FoldToggle } from '../ui/Fold.js'
import { OrderGlide } from '../ui/OrderGlide.js'
import { useProjectLabel } from '../ui/ProjectLabel.js'
import { secretInput } from '../ui/secret.js'
import { Tipped } from '../ui/Tipped.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { groupTitle, shortName, type FoldedGroup, type PackageIssue } from './packageGroups.js'
import { importOffers, keyLabel, passes, problemText, type Dismissed } from './packageView.js'
import './packages.css'

const DISMISSED_KEY = 'even-keel.packages.imports'

function readDismissed(): Dismissed {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '{}')
    return typeof raw === 'object' && raw !== null ? (raw as Dismissed) : {}
  } catch {
    return {}
  }
}

/** The servers of a repository's committed `.mcp.json` the catalog does not have; a dismissal holds until the list changes. */
export function ImportOffers({ view, projects }: { view: PackagesView; projects: string[] }) {
  const { send, sending, failure } = useCommand()
  const [dismissed, setDismissed] = useState(readDismissed)
  const label = useProjectLabel()
  const offers = importOffers(view, projects, dismissed)
  if (offers.length === 0) return null

  const dismiss = (project: string, servers: string[]) => {
    const next = { ...dismissed, [project]: servers.join(',') }
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
    setDismissed(next)
  }

  return (
    <div className="packages__offers">
      {offers.map(({ project, servers }) => (
        <Band
          key={project}
          tone="warn"
          action={
            <>
              <button type="button" className="button button--small" onClick={() => dismiss(project, servers)}>
                {t.packages.importDismiss}
              </button>
              <button type="button" className="button button--small button--primary" disabled={sending} onClick={() => void send('packages/import', { project })}>
                {t.packages.importAdd}
              </button>
            </>
          }
        >
          <span>
            {t.packages.import(label(project), servers.join(', '))} <HelpTip text={t.packages.importTip} />
          </span>
        </Band>
      ))}
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </div>
  )
}

/** The id of a package's row, for a problem's link to it. */
export const rowId = (scope: string, name: string) => `package-${scope}-${name.replace(/\W/g, '-')}`

/** Each problem a line of its own, with the way to its package's row (`go`) or what else fixes it (`action`). */
export function IssueBands({ issues, go, action }: { issues: PackageIssue[]; go: (name: string) => void; action?: (issue: PackageIssue) => ReactNode }) {
  if (issues.length === 0) return null
  return (
    <div className="packages__issues">
      {issues.map((issue) => (
        <Band
          key={`${issue.name ?? ''}:${JSON.stringify(issue.problem)}`}
          tone={passes(issue.problem) ? 'note' : 'error'}
          action={
            action?.(issue) ??
            (issue.name !== null && (
              <button type="button" className="button button--small" onClick={() => go(issue.name!)}>
                {t.packages.toRow}
              </button>
            ))
          }
        >
          {issue.name !== null && <code className="packages__issue-name">{issue.name}</code>}
          <Tipped tip={problemTip(issue.problem)} focusable inline>
            {problemText(issue.problem)}
          </Tipped>
        </Band>
      ))}
    </div>
  )
}

export function problemTip(problem: PackageProblem): string {
  const tip = t.packages.problemTip
  switch (problem.kind) {
    case 'installFailed':
      return tip.installFailed(say(problem.notice))
    case 'noTrackerMcp':
      return tip.noTrackerMcp(problem.server)
    case 'browser':
      return tip.browser(say(problem.notice))
    case 'unsupported':
      return problem.skills === true ? tip.noHooks(problem.agent) : tip.unsupported(problem.agent)
    default:
      return tip[problem.kind]
  }
}

interface GroupProps {
  group: FoldedGroup
  /** Where the rows' ids come from (`rowId`). */
  scope: string
  /** The package whose details are open: a folded one unfolds the group. */
  open: string | null
  /** What is not folded is nothing to choose by: the folded rows stand open. */
  bare: boolean
  /** The name of the column of switches. */
  column: string
  /** The button that unfolds: its label by the number of folded rows, and its tip. */
  more: { label: (count: number) => string; tip: string }
  /** A row, keyed by its package's name. */
  children: (pkg: PackageView) => ReactNode
}

/**
 * A group of packages by source: its name and count, the rows split by lines, the folded ones under "N more" and after
 * the rest once unfolded. Rows that come or go glide its height; one that leaves the folded part glides up to its place.
 */
export function GroupBox({ group, scope, open, bare, column, more, children }: GroupProps) {
  const box = useRef<HTMLElement>(null)
  // Once unfolded it stays: an install must not fold the other rows away under the pointer.
  const [held, setHeld] = useState(false)
  const unfolded = held || bare || group.folded.some((each) => each.name === open)
  if (unfolded && !held) setHeld(true)
  const shown = unfolded ? [...group.packages, ...group.folded] : group.packages
  // The pressed "N more" goes with the press: the focus moves to the first row it brought.
  const brought = useRef<string | null>(null)
  useEffect(() => {
    if (brought.current === null) return
    document.getElementById(rowId(scope, brought.current))?.querySelector('button')?.focus({ preventScroll: true })
    brought.current = null
  }, [held, scope])
  useHeightGlide(box, shown.length)
  const title = groupTitle(group)
  const unfold = () => {
    brought.current = group.folded[0]!.name
    setHeld(true)
  }
  return (
    <section ref={box} className="packages__group" aria-label={title ?? undefined}>
      <header className="packages__group-head">
        <span className="packages__group-title">{title}</span>
        {group.kind !== 'mcp' && group.kind !== 'own' && <span className="packages__group-aside">{t.packages.kind.plugin}</span>}
        <span className="packages__group-count">{group.packages.length + group.folded.length}</span>
        <span className="packages__group-column">{column}</span>
      </header>
      <ul className="packages__rows">{shown.map(children)}</ul>
      <OrderGlide list={box} order={[...group.packages, ...group.folded].map((each) => each.name).join(' ')} />
      {!unfolded && group.folded.length > 0 && (
        <Tipped tip={more.tip} inline>
          <button type="button" className="button button--small button--quiet packages__more" onClick={unfold}>
            {more.label(group.folded.length)}
          </button>
        </Tipped>
      )}
    </section>
  )
}

interface LineProps {
  pkg: PackageView
  /** What the package is for (`aboutPackage`); `null` — only its name. */
  about: string | null
  /** The id the problems link to. */
  id: string
  open: boolean
  onToggle: () => void
  /** A problem that does not pass by itself. */
  alert?: boolean
  /** What stands at the row's right: a switch, a button. */
  aside: ReactNode
  /** Its details, folded under it. */
  children: () => ReactNode
}

/**
 * One package on one line, what it is for muted under it: its name never pushes the controls onto a second one.
 * On a phone the state is a line of its own, which an install brings or takes away: the row glides to its new height.
 */
export function PackageLine({ pkg, about, id, open, onToggle, alert = false, aside, children }: LineProps) {
  const main = useRef<HTMLDivElement>(null)
  useHeightGlide(main, [pkg.version, pkg.latest, pkg.installed, pkg.installing, pkg.error !== null, pkg.removed, pkg.unpinned.length].join(' '))
  return (
    <li id={id} data-glide={pkg.name} className={pkg.removed ? 'packages__line packages__line--removed' : 'packages__line'}>
      <div ref={main} className="packages__line-main">
        <FoldToggle className="packages__name" aria-controls={`${id}-details`} aria-expanded={open} aria-label={t.packages.details(pkg.name)} onClick={onToggle}>
          {alert && <span className="lamp lamp--error" role="img" aria-label={t.packages.problemsLabel} />}
          <code className="packages__name-text">{shortName(pkg)}</code>
          <BrowserPreviewTag name={pkg.name} />
        </FoldToggle>
        <PackageMeta pkg={pkg} />
        <span className="packages__aside">{aside}</span>
        {about !== null && <span className="packages__about">{about}</span>}
      </div>
      <FoldBody id={`${id}-details`} open={open}>
        {() => <div className="packages__details">{children()}</div>}
      </FoldBody>
    </li>
  )
}

/** The version, a newer one, an install under way or failed: a muted strip after the name. */
function PackageMeta({ pkg }: { pkg: PackageView }) {
  const failed = pkg.installing ? null : pkg.error
  const version = pkg.version ?? (pkg.installed || pkg.installing || failed !== null ? null : t.packages.notInstalled)
  return (
    <span className="packages__meta">
      {version !== null && <span className="packages__version">{version}</span>}
      {pkg.latest !== null && !pkg.installing && (
        <Tipped className="packages__latest" tip={t.packages.latestTip(pkg.latest, pkg.fetched === null ? null : formatAgo(pkg.fetched, new Date()))} focusable inline>
          → {pkg.latest}
        </Tipped>
      )}
      {pkg.installing && <span className="packages__busy">{t.packages.installing}</span>}
      {failed !== null && (
        <Tipped className="packages__failed" tip={say(failed)} focusable inline>
          {t.packages.problem.installFailed}
        </Tipped>
      )}
      {pkg.removed && <span className="packages__version">{t.packages.removed}</span>}
      {pkg.unpinned.length > 0 && !pkg.installing && (
        <Tipped className="chip packages__unpinned" tip={t.packages.unpinnedTip(pkg.unpinned.join(', '))} focusable inline>
          {t.packages.unpinned}
        </Tipped>
      )}
    </span>
  )
}

/**
 * Whether npm runs the install scripts of the package's servers: off unless the package needs them. `checked` is what
 * the switch shows, the press held until the state carries it (`useOptimistic`).
 */
export function ScriptsSwitch({ pkg, checked, busy, onChange }: { pkg: PackageView; checked: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  if (pkg.scripts === null) return null
  return (
    <div className="packages__switch-row">
      <span className="packages__label">
        {t.packages.scripts}
        <HelpTip text={t.packages.scriptsHint} />
      </span>
      <Switch checked={checked} busy={busy} label={t.packages.scriptsLabel(pkg.name)} onChange={onChange} />
    </div>
  )
}

/** In place of a built-in package's switches (BTN-986): every project has it. */
export function BuiltInTag() {
  return (
    <Tipped className="tag" tip={t.packages.builtInTip} focusable inline>
      {t.packages.builtIn}
    </Tipped>
  )
}

/** What a package brings, the first line of its details. */
export function PackageBrings({ pkg }: { pkg: PackageView }) {
  return (
    <p className="packages__brings">
      <span>{pkg.servers.length === 0 ? t.packages.noServers : t.packages.servers(pkg.servers.join(', '))}</span>
      {pkg.extras && (
        <Tipped className="tag packages__extras" tip={t.packages.extrasTip} focusable inline>
          {t.packages.extras}
        </Tipped>
      )}
    </p>
  )
}

/**
 * A package's settings, a field per key; `project` — the project's own values (`values`) over the package's. A `null`
 * value is a secret's (BTN-1116): the page never has it, the field stays empty and shows only that one is set.
 */
export function PackageSettings({ pkg, project, values }: { pkg: PackageView; project?: string; values?: Record<string, string | null> }) {
  const keys = Object.keys(pkg.settings)
  if (keys.length === 0) return <p className="packages__quiet">{t.packages.noSettings}</p>
  return (
    <div className="packages__fields">
      <span className="packages__label">
        {project === undefined ? t.packages.settingsBase : t.packages.settingsProject}
        <HelpTip text={t.packages.settingsHint} />
      </span>
      {keys.map((key) => {
        const shared = pkg.settings[key] ?? null
        const own = values?.[key]
        const field = { name: pkg.name, settingKey: key, project }
        if (project === undefined) return shared === null ? <SettingField key={key} {...field} secret value="" placeholder={t.packages.keySaved} /> : <SettingField key={key} {...field} value={shared} placeholder="" />
        if (shared === null || own === null) {
          const placeholder = own === undefined ? t.packages.secretInherited : own === null ? t.packages.keySaved : own
          return <SettingField key={key} {...field} secret value="" placeholder={placeholder} own={own !== undefined} />
        }
        return <SettingField key={key} {...field} value={own === undefined || own === shared ? '' : own} placeholder={shared} />
      })}
    </div>
  )
}

interface SettingFieldProps {
  name: string
  settingKey: string
  project?: string
  value: string
  placeholder: string
  /** The value is never shown: the field starts empty, an empty one keeps what is set. */
  secret?: boolean
  /** A project's own secret: the mark that puts the inherited one back. */
  own?: boolean
}

/**
 * Sent on Enter or when it loses the focus; an empty field goes back to the value it inherits, a secret's keeps the
 * value it has and goes back only by the "own" mark.
 */
function SettingField({ name, settingKey, project, value, placeholder, secret = false, own = false }: SettingFieldProps) {
  const { send, sending, failure } = useCommand()
  const [draft, setDraft] = useState(value)
  const [base, setBase] = useState(value)
  if (base !== value) {
    setBase(value)
    setDraft(value)
  }
  const commit = (event?: FormEvent) => {
    event?.preventDefault()
    if (draft === value || (secret && draft.trim() === '')) return
    void send('packages/setting', { name, key: settingKey, value: draft.trim() === '' ? null : draft, project }).then((sent) => {
      if (sent && secret) setDraft('')
    })
  }

  return (
    <form className="packages__field" onSubmit={commit}>
      <label className="packages__field-name">
        {own ? (
          <span className="packages__field-key">
            <code>{settingKey}</code>
            <Inherit own shared={t.packages.secretHidden} disabled={sending} onReset={() => void send('packages/setting', { name, key: settingKey, value: null, project })} />
          </span>
        ) : (
          <code>{settingKey}</code>
        )}
        <input
          className="packages__input"
          {...secretInput(secret)}
          value={draft}
          placeholder={placeholder}
          disabled={sending}
          aria-invalid={failure !== null}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => commit()}
        />
      </label>
      {failure !== null && <span className="packages__error">{say(failure)}</span>}
    </form>
  )
}

/** Keys, a field each: the page sees only whether one is set. `titled` — under their own label, inside a package's details. */
export function KeyList({ keys, titled = true }: { keys: KeyView[]; titled?: boolean }) {
  if (keys.length === 0) return null
  return (
    <div className="packages__fields">
      {titled && (
        <span className="packages__label">
          {t.packages.keys}
          <HelpTip text={t.packages.keysTip} />
        </span>
      )}
      {keys.map((key) => (
        <KeyRow key={key.name} entry={key} />
      ))}
    </div>
  )
}

function KeyRow({ entry }: { entry: KeyView }) {
  const { send, sending, failure } = useCommand()
  const [value, setValue] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (await send('packages/key', { name: entry.name, value })) setValue('')
  }
  const readers = entry.packages.length === 0 ? t.packages.keyTracker : entry.packages.join(', ')
  const label = keyLabel(entry.name, t.secrets.purpose)

  return (
    <form className="packages__field" onSubmit={(event) => void submit(event)}>
      <span className="packages__field-name">
        <Tipped className="packages__key-name" tip={t.packages.keyReads(entry.name, readers)} focusable inline>
          {label}
        </Tipped>
        {!entry.set && <span className="chip packages__unset">{t.packages.keyUnset}</span>}
      </span>
      <span className="packages__key-form">
        <input
          className="packages__input"
          {...secretInput()}
          value={value}
          placeholder={entry.set ? t.packages.keySaved : undefined}
          aria-label={t.packages.keyValue(label)}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="button button--small" disabled={sending || value === ''}>
          {t.packages.keySave}
        </button>
      </span>
      {failure !== null && <span className="packages__error">{say(failure)}</span>}
    </form>
  )
}
