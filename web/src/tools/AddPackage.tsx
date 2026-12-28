import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SERVER_NAME } from '../../../src/packages/settings.js'
import type { PackagesView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { FoldPresence } from '../ui/Fold.js'
import { CloseIcon, PlugIcon, PlusIcon, ServerIcon } from '../ui/icons.js'
import { useProjectLabel } from '../ui/ProjectLabel.js'
import { Select } from '../ui/Select.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { addablePlugins } from './packageGroups.js'
import { serverPairs, type Transport } from './packageView.js'
import { filledEntry, parseServers, serverBlock, type PastedServer } from './serverJson.js'
import './addPackage.css'

type Kind = 'plugin' | 'mcp'

const EXAMPLES: Record<Transport, string> = { http: 'Authorization: Bearer ${API_TOKEN}', stdio: 'API_URL=https://api.example.com' }

const JSON_EXAMPLE = `{
  "mcpServers": {
    "docs": {
      "url": "https://example.com/mcp"
    }
  }
}`

/**
 * "Add a package": a dialog that asks for the kind first, then for that kind's fields. From the catalog (no `project`)
 * a package goes to every project; from a project's packages it is on in that project unless the dialog says otherwise.
 */
export function AddPackage({ view, project, label = t.packages.addOpen, className = 'button button--small packages__add' }: { view: PackagesView; project?: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <PlusIcon />
        {label}
      </button>
      {open && createPortal(<AddDialog view={view} projects={project === undefined ? [] : [project]} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

/** The plugin step on a chosen plugin and project, from a link (`?add=`); while Claude Code does not know Even Keel's marketplace, it asks to add it first. */
export function AddPlugin({ view, plugin, project, onClose }: { view: PackagesView; plugin: string; project: string; onClose: () => void }) {
  return createPortal(<AddDialog view={view} projects={[project]} initial={{ plugin, project }} onClose={onClose} />, document.body)
}

interface Initial {
  plugin: string
  project: string
}

function AddDialog({ view, projects, initial, onClose }: { view: PackagesView; projects: string[]; initial?: Initial; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const [kind, setKind] = useState<Kind | null>(initial === undefined ? null : 'plugin')
  const { state } = useLive()
  const [asking, setAsking] = useState(initial !== undefined && view.marketplace?.known === false &&
    state?.account.accounts.some((entry) => entry.agent === 'claude') === true)
  const title = useId()
  const frame = useRef<HTMLDivElement>(null)
  const [input, setInput] = useState<ServerInput>('fields')
  useHeightGlide(frame, asking ? 'asking' : `${kind} ${input}`)

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  // The pressed choice or Back leaves with its step: the focus goes to the first control of the new one.
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('.add-package__kinds button, .add-package__body :is(input:not([type="radio"]), textarea, button):not(.help), .add-package__foot .button--primary')?.focus()
  }, [kind, asking])

  const back = () => {
    setKind(null)
    setInput('fields')
  }
  const steps = { view, projects, initial, onBack: back, onClose }
  return (
    <dialog
      ref={dialog}
      className="add-package"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div ref={frame} className="add-package__frame add-package__frame--steps">
        <header className="add-package__head">
          <h2 id={title} className="add-package__title">
            {asking ? t.packages.marketplaceAsk : kind === null ? t.packages.addOpen : t.packages.addKind[kind].title}
          </h2>
          <button type="button" className="panel__close" aria-label={t.packages.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {asking && view.marketplace !== null ? (
          <MarketplaceStep name={view.marketplace.name} onDone={() => setAsking(false)} />
        ) : (
          <>
            {kind === null && <KindStep onPick={setKind} />}
            {kind === 'plugin' && <PluginStep {...steps} />}
            {kind === 'mcp' && <ServerStep {...steps} input={input} onInput={setInput} />}
          </>
        )}
      </div>
    </dialog>
  )
}

function KindStep({ onPick }: { onPick: (kind: Kind) => void }) {
  const icons: Record<Kind, ReactNode> = { plugin: <PlugIcon />, mcp: <ServerIcon /> }
  return (
    <div className="add-package__kinds add-package__kinds--list">
      {(['plugin', 'mcp'] as const).map((kind) => (
        <button key={kind} type="button" className="add-package__kind" onClick={() => onPick(kind)}>
          <span className="add-package__kind-icon">{icons[kind]}</span>
          <span className="add-package__kind-title">{t.packages.addKind[kind].title}</span>
          <span className="add-package__kind-desc">{t.packages.addKind[kind].hint}</span>
        </button>
      ))}
    </div>
  )
}

/** Chain sessions get Even Keel's plugins without the marketplace; either answer goes on to the plugin. */
function MarketplaceStep({ name, onDone }: { name: string; onDone: () => void }) {
  const { send, sending, failure } = useCommand()
  return (
    <div className="add-package__form">
      <div className="add-package__body">
        <p className="add-package__question">{t.packages.marketplaceQuestion(name)}</p>
      </div>
      <FoldPresence>{failure !== null && <p role="alert" className="notice notice--error add-package__failure">{say(failure)}</p>}</FoldPresence>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button" onClick={onDone}>
          {t.packages.marketplaceNo}
        </button>
        <button type="button" className="button button--primary" disabled={sending} onClick={() => void send('packages/marketplace', {}).then((done) => done && onDone())}>
          {t.packages.marketplaceYes}
        </button>
      </footer>
    </div>
  )
}

interface StepProps {
  view: PackagesView
  projects: string[]
  initial?: Initial
  onBack: () => void
  onClose: () => void
}

function PluginStep({ view, projects, initial, onBack, onClose }: StepProps) {
  const { send, sending, failure } = useCommand()
  const addable = addablePlugins(view, initial?.plugin)
  const names = addable.map((each) => `${each.plugin}@${each.marketplace}`)
  const [picked, setPicked] = useState(initial !== undefined && names.includes(initial.plugin) ? initial.plugin : (names[0] ?? ''))
  const [where, setWhere] = useState(initial?.project ?? projects[0] ?? '')
  const found = addable.find((each) => `${each.plugin}@${each.marketplace}` === picked)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (found !== undefined && (await send('packages/plugin', { ...found, project: where || undefined }))) onClose()
  }

  return (
    <StepForm failure={failure} ready={found !== undefined && !sending} onSubmit={submit} onBack={onBack} onClose={onClose}>
      {names.length === 0 ? (
        <p className="add-package__empty">{t.packages.noAvailable}</p>
      ) : (
        <>
          <Field label={t.packages.plugin}>
            {(id) => (
              <Select
                id={id}
                className="add-package__input"
                value={picked}
                options={addable.map((each, index) => ({ value: names[index]!, label: each.plugin, aside: <span className="select__aside">{each.marketplace}</span>, keywords: each.marketplace }))}
                onChange={setPicked}
                search={{ placeholder: t.packages.pluginSearch, none: t.packages.pluginNone }}
              />
            )}
          </Field>
          <WhereField projects={projects} value={where} onChange={setWhere} />
        </>
      )}
    </StepForm>
  )
}

/** How the server is told: by the fields, or by the JSON a README gives, which fills them. */
type ServerInput = 'fields' | 'json'

function ServerStep({ view, projects, input, onInput, onBack, onClose }: StepProps & { input: ServerInput; onInput: (input: ServerInput) => void }) {
  const { send, sending, failure } = useCommand()
  const [name, setName] = useState('')
  const [transport, setTransport] = useState<Transport>('http')
  const [target, setTarget] = useState('')
  const [pairs, setPairs] = useState('')
  const [where, setWhere] = useState(projects[0] ?? '')
  const [json, setJson] = useState('')
  const [filled, setFilled] = useState<PastedServer | null>(null)
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const nameField = useRef<HTMLInputElement>(null)
  const jsonField = useRef<HTMLTextAreaElement>(null)
  const toJson = useRef(false)

  const taken = new Set(view.packages.filter((each) => !each.removed).map((each) => each.name))
  const pasted = parseServers(json)
  const servers = pasted.kind === 'servers' ? pasted.servers : []
  const many = servers.length > 1
  const single = servers.length === 1 ? servers[0]! : null
  const chosen = many ? servers.filter((each) => serverBlock(each, taken) === null && !skipped.has(each.name)) : []

  const entry = filledEntry(transport, target, pairs, filled)
  const pairsWrong = serverPairs(transport, pairs) === null
  const typed = name.trim()
  const nameError = typed === '' ? undefined : !SERVER_NAME.test(typed) ? t.packages.nameInvalid : taken.has(typed) && !sending ? t.packages.nameTaken : undefined
  const jsonError =
    pasted.kind === 'notJson' ? t.packages.jsonNotJson(pasted.line)
    : pasted.kind === 'noServers' ? t.packages.jsonNoServers
    : single !== null && !single.usable ? t.packages.jsonNoTarget(single.name)
    : undefined
  const ready = input === 'fields' ? typed !== '' && nameError === undefined && entry !== null
    : many ? chosen.length > 0 && !adding
    : single?.usable === true

  /** The fields show the server of the JSON, for the person to check before Add. */
  const fill = (server: PastedServer) => {
    // A name of an earlier paste goes with it; one the person typed stays for a server without a name.
    setName(server.name !== '' ? server.name : name === filled?.name ? '' : name)
    setTransport(server.transport)
    setTarget(server.target)
    setPairs(server.pairs)
    setFilled(server)
    onInput('fields')
  }
  const onlyServer = (text: string) => {
    const found = parseServers(text)
    return found.kind === 'servers' && found.servers.length === 1 && found.servers[0]!.usable ? found.servers[0]! : null
  }
  const takeJson = (text: string, pastedWhole: boolean) => {
    setJson(text)
    const only = pastedWhole ? onlyServer(text) : null
    if (only !== null) fill(only)
  }
  const pasteIntoTarget = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData('text')
    if (!text.trim().startsWith('{')) return
    event.preventDefault()
    takeJson(text, true)
    if (onlyServer(text) !== null) return
    toJson.current = true
    onInput('json')
  }

  useEffect(() => {
    if (filled !== null) nameField.current?.focus()
  }, [filled])

  // The field the paste left goes with the fields: the focus follows its text.
  useEffect(() => {
    if (input !== 'json' || !toJson.current) return
    toJson.current = false
    jsonField.current?.focus()
  }, [input])

  const add = (server: string, of: Record<string, unknown>) => send('packages/server', { name: server, server: of, project: where || undefined })
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (input === 'fields') {
      if (entry !== null && (await add(typed, entry))) onClose()
    } else if (single !== null) {
      fill(single)
    } else {
      await whilePressed(async () => {
        setAdding(true)
        // One at a time; the ones already in show as taken should a later one be refused.
        for (const server of chosen) {
          if (!(await add(server.name, server.entry))) return setAdding(false)
        }
        onClose()
      })
    }
  }
  const http = transport === 'http'
  const kept = filled !== null && filled.transport === transport ? filled.aside : []
  const submitLabel = input === 'fields' ? undefined : single !== null ? t.packages.jsonFill : chosen.length > 0 ? t.packages.jsonAdd(chosen.length) : undefined

  return (
    <StepForm failure={failure} ready={ready && !sending} submit={submitLabel} onSubmit={submit} onBack={onBack} onClose={onClose}>
      <div className="add-package__switch" role="radiogroup" aria-label={t.packages.input}>
        {(['fields', 'json'] as const).map((each) => (
          <label key={each} className="add-package__option">
            <input type="radio" name="input" value={each} checked={input === each} onChange={() => onInput(each)} />
            {t.packages.inputs[each]}
          </label>
        ))}
      </div>
      {input === 'json' ? (
        <>
          <Field label={t.packages.json} hint={t.packages.jsonHint} error={jsonError}>
            {(id) => (
              <textarea
                ref={jsonField}
                id={id}
                className="add-package__input add-package__input--mono"
                rows={8}
                value={json}
                placeholder={JSON_EXAMPLE}
                aria-invalid={jsonError !== undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => takeJson(event.target.value, /^insertFrom(Paste|Drop)/.test((event.nativeEvent as InputEvent).inputType ?? ''))}
              />
            )}
          </Field>
          {many && (
            <>
              <PastedList
                servers={servers}
                taken={taken}
                skipped={skipped}
                onToggle={(server) => setSkipped((now) => new Set(now.has(server) ? [...now].filter((each) => each !== server) : [...now, server]))}
              />
              <WhereField projects={projects} value={where} onChange={setWhere} server />
            </>
          )}
        </>
      ) : (
        <>
          {filled !== null && filled.ignored.length > 0 && <p className="notice notice--warn">{t.packages.jsonIgnored(filled.ignored.join(', '))}</p>}
          <Field label={t.packages.serverName} hint={t.packages.serverNameHint} error={nameError}>
            {(id) => (
              <input
                ref={nameField}
                id={id}
                className="add-package__input add-package__input--mono"
                value={name}
                placeholder="docs"
                aria-invalid={nameError !== undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <fieldset className="add-package__field">
            <legend className="add-package__label add-package__legend">{t.packages.transport}</legend>
            <div className="add-package__switch">
              {(['http', 'stdio'] as const).map((each) => (
                <label key={each} className="add-package__option">
                  <input type="radio" name="transport" value={each} checked={transport === each} onChange={() => setTransport(each)} />
                  {t.packages.transports[each]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={http ? t.packages.serverUrl : t.packages.serverCommand} hint={http ? t.packages.serverUrlHint : t.packages.serverCommandHint}>
            {(id) => (
              <input
                id={id}
                className="add-package__input add-package__input--mono"
                value={target}
                placeholder={http ? 'https://mcp.example.com/mcp' : 'npx -y @scope/server@1'}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTarget(event.target.value)}
                onPaste={pasteIntoTarget}
              />
            )}
          </Field>
          <Field label={http ? t.packages.headers : t.packages.env} hint={t.packages.pairsHint(EXAMPLES[transport])} error={pairsWrong ? t.packages.pairsInvalid(EXAMPLES[transport]) : undefined}>
            {(id) => (
              <textarea
                id={id}
                className="add-package__input add-package__input--mono"
                rows={3}
                value={pairs}
                placeholder={EXAMPLES[transport]}
                aria-invalid={pairsWrong}
                spellCheck={false}
                onChange={(event) => setPairs(event.target.value)}
              />
            )}
          </Field>
          {kept.length > 0 && <p className="add-package__lead">{t.packages.jsonAside(kept.join(', '))}</p>}
          <WhereField projects={projects} value={where} onChange={setWhere} server />
        </>
      )}
    </StepForm>
  )
}

/** The servers of a JSON that has several: the ticked ones are added, one that cannot be says why. */
function PastedList({ servers, taken, skipped, onToggle }: { servers: PastedServer[]; taken: ReadonlySet<string>; skipped: ReadonlySet<string>; onToggle: (name: string) => void }) {
  return (
    <ul className="add-package__servers">
      {servers.map((server) => {
        const block = serverBlock(server, taken)
        return (
          <li key={server.name}>
            <label className="add-package__server">
              <input type="checkbox" checked={block === null && !skipped.has(server.name)} disabled={block !== null} onChange={() => onToggle(server.name)} />
              <span className="add-package__server-head">
                <span className="add-package__server-name">{server.name}</span>
                {block !== null && <span className="tag">{t.packages.jsonBlocked[block]}</span>}
              </span>
              {server.target !== '' && <span className="add-package__server-target">{server.target}</span>}
              {server.ignored.length > 0 && <span className="add-package__server-ignored">{t.packages.jsonIgnored(server.ignored.join(', '))}</span>}
            </label>
          </li>
        )
      })}
    </ul>
  )
}

/** Every project or only the one the dialog was opened for; from the catalog there is no choice: every project (a server: none, it lands off). */
function WhereField({ projects, value, onChange, server = false }: { projects: string[]; value: string; onChange: (value: string) => void; server?: boolean }) {
  const name = useProjectLabel()
  if (projects.length === 0) return null
  const options = [{ value: '', label: server ? t.packages.whereNone : t.packages.whereAll }, ...projects.map((project) => ({ value: project, label: t.packages.whereOne(name(project)) }))]
  return (
    <Field label={t.packages.where} hint={server ? t.packages.whereHintServer : t.packages.whereHint}>
      {(id) => <Select id={id} className="add-package__input" value={value} options={options} onChange={onChange} />}
    </Field>
  )
}

/** A label with its help behind a tip, the control, and the error under it when there is one. */
/**
 * A dialog's field under its name; `error`, or else `line` (what a check found), is a strip glued under it. The field
 * always stands in the strip's box, so one that comes or goes does not remount the field and take its focus.
 */
export function Field({ label, hint, error, line = null, children }: { label: string; hint?: string; error?: string; line?: StripLine | null; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="add-package__field">
      <span className="add-package__label-row">
        <label className="add-package__label" htmlFor={id}>
          {label}
        </label>
        {hint !== undefined && <HelpTip text={hint} align="start" />}
      </span>
      <FieldStrip line={error === undefined ? line : { tone: 'error', text: error }} fold wide>
        {children(id)}
      </FieldStrip>
    </div>
  )
}

interface StepFormProps {
  failure: ReturnType<typeof useCommand>['failure']
  ready: boolean
  /** The primary button's label; Add by default. */
  submit?: string
  onSubmit: (event: FormEvent) => Promise<void>
  onBack: () => void
  onClose: () => void
  children: ReactNode
}

/** The fields of a kind, the failure of the last try, and Back · Cancel · Add level at the bottom. */
function StepForm({ failure, ready, submit = t.packages.add, onSubmit, onBack, onClose, children }: StepFormProps) {
  return (
    <form className="add-package__form" onSubmit={(event) => void onSubmit(event)}>
      <div className="add-package__body">
        {children}
      </div>
      <FoldPresence>{failure !== null && <p role="alert" className="notice notice--error add-package__failure">{say(failure)}</p>}</FoldPresence>
      <footer className="add-package__foot">
        <button type="button" className="button" onClick={onBack}>
          ← {t.packages.back}
        </button>
        <span className="add-package__spacer" />
        <button type="button" className="button" onClick={onClose}>
          {t.packages.cancel}
        </button>
        <button type="submit" className="button button--primary" disabled={!ready}>
          {submit}
        </button>
      </footer>
    </form>
  )
}
