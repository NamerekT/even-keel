import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import './projectSettingsTabs.css'
import { useDraftKeys } from '../hotkeys/draftKeys.js'
import { useLocation } from 'react-router'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { asksMachineSettings, asksSharedSettings } from './settingsStore.js'
import { ProjectMachineSettings } from './ProjectMachineSettings.js'
import { useRepoBranches } from './BranchField.js'
import { GROUPS, keysOf, same, type GroupId } from './projectSettingsDraft.js'
import { BUILTIN } from '../../../src/builtin/model.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { ChainRules } from '../../../src/chain/rules.js'
import type { ConfigView, ProjectForm } from '../../../src/state.js'
import type { Task } from '../../../src/tracker/model.js'
import { offeredProviders } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { changed, sent, type Value } from './settingsDraft.js'
import { modelKey, namedProviders } from './settingsRun.js'
import { IconTabs, tabId } from './IconTabs.js'
import { SettingsNav } from './SettingsNav.js'
import { useNarrow } from '../layout/useNarrow.js'
import { PROJECT_ICONS } from './settingsIcons.js'
import { type RuleKey, rulesOf, SAVE_LANDING_MS, SaveBar, unplaced, useFieldErrors } from './settingsParts.js'
import { newMilestones, ruleChoicesOf, sourceTasks } from './settingsRows.js'
import { useSourceMoves } from './SourceMoves.js'
import { useVocabularies, VocabularyReading } from './useVocabularies.js'
import { useModelCatalog } from './useModels.js'
import { useModelReset } from './modelReset.js'
import { formOf, profileOf, valuesOf } from './projectForm.js'
import { projectScope as scopeOf, sourceScope, useDraft, useTab } from './settingsStore.js'
import { invalidPending, TableDraft, validateTables } from './settingsTableDraft.js'
import { ProjectNotify } from './NotifySettings.js'
import { panelFields } from './projectSettingsFields.js'
import { ProjectRepoTab } from './ProjectRepoTab.js'
import { ProjectTrackerTab } from './ProjectTrackerTab.js'
import { ProjectSessionsTab } from './ProjectSessionsTab.js'
import { ProjectCiTab } from './ProjectCiTab.js'
import { poolShown, ProjectMachinesTab } from './ProjectMachinesTab.js'
import { CloseIcon } from '../ui/icons.js'
import { MachineMark } from '../ui/MachineIcon.js'
import './settings.css'

export { useSettingsDirty } from './projectSettingsDraft.js'

/** The project settings panel: the draft, the save and the frame; each tab draws its own rows. */
export function SettingsPanel({
  project,
  form,
  config,
  configError,
  tasks,
  onClose,
}: {
  project: string
  form: ProjectForm
  config: ConfigView
  configError: Notice | null
  /** The project's tasks: their statuses and labels are offered in the chain rules. */
  tasks: readonly Task[]
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const { send, sending, failure } = useCommand()
  const { state } = useLive()
  const profile = profileOf(state, project, form.tracker)
  const profileRules: Partial<ChainRules> = profile?.rules ?? {}
  const saved = valuesOf(form, profileRules)
  const [current, setDraft] = useDraft(scopeOf(project), saved, same)
  const landing = useLanding(JSON.stringify(saved), SAVE_LANDING_MS)
  const draft = current!
  const machine = useMachineFilter().selected
  const location = useLocation()
  const asked = asksSharedSettings(location.state)
  /** The machine whose view asked for the shared tabs; another machine picked opens on its own settings again. */
  const [sharedFor, setSharedFor] = useState<string | null>(asked ? (machine?.id ?? null) : null)
  // A fix leads to a shared tab (EKR-156): the panel opens there even when it was already open on the machine's own.
  useEffect(() => { if (asked && machine !== null) setSharedFor(machine.id) }, [asked, location.key, machine?.id])
  // A machine view's field found by the search (BTN-2094) leads back to that view from its shared tabs.
  const backToMachine = asksMachineSettings(location.state)
  useEffect(() => { if (backToMachine) setSharedFor(null) }, [backToMachine, location.key])
  const [picked, setOpen] = useTab<GroupId>(scopeOf(project), 'repo')
  const shownGroups = GROUPS.filter(({ id }) => id !== 'machines' || poolShown(state))
  // A tab hidden since it was opened (the hub's last machine elsewhere revoked) gives way to the first one.
  const open = shownGroups.some(({ id }) => id === picked) ? picked : 'repo'
  const { vocabularies, reading } = useVocabularies(state?.projects.includes(project) === true ? [project] : [])
  const dirty = (id: GroupId) => changed(draft, keysOf(id), same).length > 0
  const narrow = useNarrow()
  const tabs = shownGroups.map(({ id }) => {
    const Icon = PROJECT_ICONS[id]
    return { id, title: t.settings.groups[id], icon: <Icon /> }
  })
  const outgoing = sent(draft, keysOf(open))
  const shared = config.shared
  const next = formOf(outgoing.form, form.name, shared, form.git)
  const base = formOf(outgoing.base, form.name, shared, form.git)
  const errorOf = useFieldErrors(project, [failure, configError], config)
  const fields = panelFields(draft, setDraft, saved, errorOf)
  const { text, editAll, revert } = fields
  const offered = offeredProviders(state?.account ?? null, namedProviders(text, [config.shared.provider, text('provider')], ['models', 'accounts']))
  // The model is offered from the account its row runs on: the project's own, else the shared one.
  const rowAccount = (provider: string) => text(`accounts.${provider}`) || (config.shared.accounts[provider] ?? '')
  const models = useModelCatalog(offered.map(rowAccount))
  const drift = state?.branchDrift[project]
  const { repo: branches, reading: branchesReading } = useRepoBranches(project, form.branch, drift)

  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('dialog[open]') === null) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const slotKey = (provider: string) => modelKey(state?.account, provider, rowAccount(provider))
  useModelReset(
    offered.map((provider) => ({ provider, choice: text(`accounts.${provider}`), account: rowAccount(provider), model: text(slotKey(provider)) })),
    models,
    (providers) => editAll(providers.map((provider) => [slotKey(provider), ''])),
  )
  const chain = rulesOf(draft.edit as Record<RuleKey, Value>)
  // The rules inherit from the profile of the tracker the draft has: a tracker changed and not saved yet brings its own.
  const ruleProfile = profileOf(state, project, text('tracker'))
  // The main tracker's tasks only: a feed's are offered in its own window (BTN-553).
  const mainTasks = sourceTasks(tasks, config.feeds[project] ?? [], null)
  const ruleChoices = ruleChoicesOf(mainTasks, vocabularies)
  const [configuring, setConfiguring] = useState(false)
  // A fix button may ask for the window open on a tab of its own ("Milestone order", BTN-792).
  const [sourceTab, openSourceTab] = useTab<string>(sourceScope(project), '')
  const moves = useSourceMoves({ state, project, feed: null, kind: text('tracker'), profile: ruleProfile, rules: chain, saved: form.moves })
  const onBuiltin = text('tracker') === BUILTIN
  const save = () =>
    landing.land(async () => {
      if (next === undefined || base === undefined) return false
      // The built-in tracker gets the milestones the rules name first: "Add a milestone" creates one (BTN-769).
      if (form.tracker === BUILTIN && onBuiltin)
        for (const name of newMilestones(next.chain, ruleChoices.milestones)) if (!(await send('builtin/milestone', { project, name }))) return false
      return send('project/settings', { project, ...next, base })
    })
  const canSave = !sending && !landing.on && next !== undefined
  const formRef = useRef<HTMLFormElement>(null)
  useDraftKeys(formRef, { canSave: canSave && dirty(open), save: () => formRef.current?.requestSubmit(), parts: [{ scope: scopeOf(project), keys: keysOf(open) }] })
  const leftover = unplaced(project, failure, config)

  const groups: Record<GroupId, () => ReactNode> = {
    repo: () => <ProjectRepoTab fields={fields} project={project} form={form} state={state} config={config} branches={branches} branchesReading={branchesReading} drift={drift} />,
    tracker: () => (
      <VocabularyReading.Provider value={reading}>
      <ProjectTrackerTab
        fields={fields}
        project={project}
        form={form}
        state={state}
        config={config}
        tasks={tasks}
        mainTasks={mainTasks}
        ruleProfile={ruleProfile}
        chain={chain}
        ruleChoices={ruleChoices}
        vocabularies={vocabularies}
        moves={moves}
        configuring={configuring}
        setConfiguring={setConfiguring}
        sourceTab={sourceTab}
        openSourceTab={openSourceTab}
        canSave={canSave}
        leftover={leftover}
        save={save}
      />
      </VocabularyReading.Provider>
    ),
    sessions: () => <ProjectSessionsTab fields={fields} project={project} form={form} state={state} shared={shared} offered={offered} rowAccount={rowAccount} models={models} />,
    ci: () => <ProjectCiTab fields={fields} project={project} state={state} shared={shared} plain={!form.git} />,
    machines: () => <ProjectMachinesTab fields={fields} project={project} slot={form.slot} state={state} />,
    notices: () => <ProjectNotify project={project} />,
  }

  // A machine's view opens on the machine in the project; the shared tabs are a press away (BTN-1279).
  if (machine !== null && sharedFor !== machine.id) {
    return (
      <aside className="panel settings" aria-label={t.settings.title}>
        <header className="panel__head settings__head">
          <span className="settings__machine">
            <MachineMark id={machine.id} color={machine.color} />
            {machine.name}
          </span>
          <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closePanel} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="settings__form">
          <ProjectMachineSettings project={project} card={machine} onShared={() => setSharedFor(machine.id)} />
        </div>
      </aside>
    )
  }

  return (
    <aside className="panel settings" aria-label={t.settings.title}>
      <header className={machine === null ? 'panel__head settings__head' : 'panel__head settings__head settings__head--back'}>
        {machine !== null && (
          <div className="settings__back-row">
            <button type="button" className="settings__back" style={{ '--machine': machine.color } as CSSProperties} onClick={() => setSharedFor(null)}>
              <MachineMark id={machine.id} color={machine.color} />
              {t.machinePanel.view.back(machine.name)}
            </button>
          </div>
        )}
        {/* On a phone the tabs are the drawer of /settings (BTN-2070): no number of tabs runs short of width there. */}
        {narrow ? (
          <SettingsNav sections={[{ id: 'tabs', groups: tabs }]} open={open} dirty={dirty} onOpen={setOpen} />
        ) : (
          <IconTabs tabs={tabs} open={open} dirty={dirty} onOpen={setOpen} />
        )}
        <button ref={closeRef} type="button" className="panel__close" aria-label={t.session.closePanel} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <TableDraft value={{ draft, setDraft }}>
      <form
        ref={formRef}
        className="settings__form"
        role={narrow ? undefined : 'tabpanel'}
        aria-labelledby={narrow ? undefined : tabId(open)}
        onSubmitCapture={(event) => {
          const invalid = invalidPending(draft, keysOf(open))
          validateTables(event, invalid)
          if (invalid.length > 0) setConfiguring(true)
        }}
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        {groups[open]()}
        {leftover !== null && <p className="notice notice--error">{say(leftover)}</p>}
        <SaveBar shown={dirty(open)} canSave={canSave} saving={sending || landing.on} late={landing.late} onRevert={() => revert(keysOf(open))} />
      </form>
      </TableDraft>
    </aside>
  )
}
