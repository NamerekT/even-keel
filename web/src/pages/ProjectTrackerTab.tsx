import { BUILTIN } from '../../../src/builtin/model.js'
import type { ChainRules } from '../../../src/chain/rules.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { ConfigView, EvenKeelState, ProjectForm } from '../../../src/state.js'
import type { Task } from '../../../src/tracker/model.js'
import type { TrackerVocabulary } from '../../../src/tracker/source.js'
import { t } from '../i18n/index.js'
import { isOpenToAll } from '../openToAll.js'
import { Band, SectionLabel } from '../ui/blocks.js'
import { BuiltinExportButton } from './BuiltinExport.js'
import { BuiltinImportButton } from './BuiltinImport.js'
import { ComponentList, ComponentRequiredSwitch, useEarlyRows } from './ComponentList.js'
import { FeedList } from './FeedList.js'
import { LabelList } from './LabelList.js'
import { MilestoneOrder } from './MilestoneOrder.js'
import { MilestoneTable } from './MilestoneTable.js'
import { ProjectTracker } from './ProjectTracker.js'
import { MilestoneFields, RuleForm, ruleText } from './RuleForm.js'
import { SourceDialog, SourceLine } from './SourceDialog.js'
import { TransferReports } from './TransferReports.js'
import type { useSourceMoves } from './SourceMoves.js'
import { profileOf, switchOf } from './projectForm.js'
import type { PanelFields } from './projectSettingsFields.js'
import { same, STATUS_KEYS } from './projectSettingsDraft.js'
import { effectiveRules, knownStatuses, ruleOrigins } from './ruleRows.js'
import { changed, edited, reverted, type Value } from './settingsDraft.js'
import { RULE_KEYS, rulesText, Section, type RuleKey } from './settingsParts.js'
import { projectScope } from './settingsStore.js'
import type { ruleChoicesOf } from './settingsRows.js'

/** The "Tracker" tab of the project settings panel, with the main tracker's window of rules, milestones and moves. */
export function ProjectTrackerTab({
  fields,
  project,
  form,
  state,
  config,
  tasks,
  mainTasks,
  ruleProfile,
  chain,
  ruleChoices,
  vocabularies,
  moves,
  configuring,
  setConfiguring,
  sourceTab,
  openSourceTab,
  canSave,
  leftover,
  save,
}: {
  fields: PanelFields
  project: string
  form: ProjectForm
  state: EvenKeelState | null
  config: ConfigView
  tasks: readonly Task[]
  /** The main tracker's tasks only: a feed's are offered in its own window (BTN-553). */
  mainTasks: readonly Task[]
  ruleProfile: ReturnType<typeof profileOf>
  chain: ChainRules
  ruleChoices: ReturnType<typeof ruleChoicesOf>
  vocabularies: readonly TrackerVocabulary[]
  moves: ReturnType<typeof useSourceMoves>
  configuring: boolean
  setConfiguring: (configuring: boolean) => void
  sourceTab: string
  openSourceTab: (tab: string) => void
  canSave: boolean
  leftover: Notice | null
  save: () => Promise<boolean>
}) {
  const { draft, setDraft, saved, text, on, editAll, revert, marks, errorOf, notes, input, inheritedSwitch } = fields
  const shared = config.shared
  const locked = config.trackerLocked.includes(project)
  const inheritedOf = (tracker: string) => effectiveRules(shared.chain, [], profileOf(state, project, tracker)?.rules ?? {})
  const inherited = inheritedOf(text('tracker'))
  const origins = ruleOrigins(chain, inherited, ruleProfile?.rules ?? {})
  // Another tracker names other statuses: the project's own status lists go back to what the new one inherits, saved with it.
  const statusesOf = (tracker: string): [string, Value][] => STATUS_KEYS.map((key) => [key, rulesText(inheritedOf(tracker))[key]])
  const statusesReset = text('tracker') !== saved.tracker && form.ownRules.some((key) => STATUS_KEYS.includes(key))
  const trackerTitle = config.trackers.find((each) => each.name === text('tracker'))?.title ?? text('tracker')
  const onBuiltin = text('tracker') === BUILTIN
  // The built-in tracker's statuses are fixed (BTN-767), its labels are the project's own and the rules apply to them (BTN-1429).
  const ruleKeys: RuleKey[] = onBuiltin ? ['requiredLabels', 'excludedLabels'] : ['active', 'terminal', 'requiredLabels', 'excludedLabels']
  // The switches of the "Labels" and "Components" tabs, which only the built-in tracker's window has (BTN-2279, BTN-2514).
  const labelKeys = onBuiltin ? ['sessionLabels'] : []
  const componentKeys = onBuiltin ? ['sessionComponents', 'componentRequired'] : []
  // Another tracker has no "Components" tab: "Sessions must choose a component" is on "Project tasks" (BTN-2615).
  const projectTaskKeys = ['requiredMilestones', 'excludedMilestones', ...(onBuiltin ? [] : ['componentRequired'])]
  const choosable = !onBuiltin && (vocabularies.some((each) => (each.components?.length ?? 0) > 0) || on('componentRequired'))
  useEarlyRows(project, onBuiltin && (configuring || sourceTab !== ''))
  return (
    <>
      <Section
        title={t.settings.sections.tracker}
        aside={
          state === null || !saved.tracker ? undefined : saved.tracker === BUILTIN ? (
            mainTasks.length > 0 ? <BuiltinExportButton state={state} project={project} /> : undefined
          ) : (
            <BuiltinImportButton state={state} project={project} tracker={String(saved.tracker)} />
          )
        }
      >
        {state !== null && (
          <ProjectTracker
            state={state}
            project={project}
            tracker={text('tracker')}
            trackerProject={text('trackerProject')}
            known={text('tracker') === saved.tracker && text('trackerProject') === saved.trackerProject}
            locked={locked}
            hasTasks={mainTasks.length > 0}
            trackerMark={marks.note('tracker')}
            trackerNote={notes('tracker')}
            box={marks.box('trackerProject')}
            mark={marks.note('trackerProject')}
            note={notes('trackerProject')}
            invalid={errorOf('trackerProject') !== null}
            onEdit={(tracker, value) =>
              setDraft(
                tracker === text('tracker')
                  ? edited(draft, 'trackerProject', value)
                  : tracker === saved.tracker
                    ? reverted(draft, saved, ['tracker', 'trackerProject', ...STATUS_KEYS])
                    : statusesOf(tracker).reduce((each, [key, value]) => edited(each, key, value), edited(edited(draft, 'tracker', tracker), 'trackerProject', '')),
              )
            }
          />
        )}
        {text('tracker') !== 'github' && input('intakeLabel', t.settings.intakeLabel, t.settings.intakeLabelHint, t.settings.intakeLabelNone)}
        {inheritedSwitch('fillMilestone', t.settings.fillMilestone, t.settings.fillMilestoneHint, shared.fillMilestone)}
      </Section>
      {state !== null && (
        <FeedList
          state={state}
          project={project}
          tasks={tasks}
          mainTitle={trackerTitle}
          main={
            <SourceLine
              kind={text('tracker')}
              title={trackerTitle}
              sourceKey={state.projectKeys[project] ?? ''}
              own={form.ownRules.length > 0 || form.moves !== undefined}
              dirty={changed(draft, [...RULE_KEYS, ...labelKeys, ...componentKeys, ...projectTaskKeys], same).length > 0 || moves.dirty}
              onConfigure={() => setConfiguring(true)}
            >
              {statusesReset && (
                <Band tone="warn" action={<button type="button" className="button button--small" onClick={() => setConfiguring(true)}>{t.settings.sourceConfigure}</button>}>
                  {t.settings.statusRulesReset}
                </Band>
              )}
            </SourceLine>
          }
        />
      )}
      {state !== null && <TransferReports state={state} project={project} tracker={String(saved.tracker ?? '')} />}
      {(configuring || sourceTab !== '') && (
        <SourceDialog
          kind={text('tracker')}
          initialTab={sourceTab === '' ? undefined : sourceTab}
          sourceKey={state?.projectKeys[project] ?? project}
          title={ruleProfile?.name ?? trackerTitle}
          note={state !== null && isOpenToAll(state, project) ? <Band tone="note">{t.project.openToAll(form.trackerProject ?? state.projectKeys[project] ?? project)}</Band> : undefined}
          tabs={[
            {
              id: 'rules',
              title: t.settings.rules,
              dirty: changed(draft, ruleKeys, same).length > 0,
              undo: [{ scope: projectScope(project), keys: ruleKeys }],
              render: () => (
                <RuleForm
                  level="project"
                  labelsOnly={onBuiltin}
                  hint={onBuiltin ? t.settings.rulesLabelsHint : undefined}
                  rules={chain}
                  inherited={inherited}
                  origins={origins}
                  profileName={ruleProfile?.name ?? null}
                  statuses={knownStatuses(
                    vocabularies.map((each) => each.statuses),
                    mainTasks.map((task) => task.status),
                    chain,
                  )}
                  labels={ruleChoices.labels}
                  onEdit={(changes) => editAll(changes.map(([key, value]) => [key, ruleText(value)]))}
                  errorOf={errorOf}
                  marks={marks}
                />
              ),
            },
            {
              id: 'milestones',
              fields: ['requiredMilestones', 'excludedMilestones'],
              title: t.settings.milestones,
              dirty: changed(draft, projectTaskKeys, same).length > 0,
              undo: [{ scope: projectScope(project), keys: projectTaskKeys }],
              render: () => (
                <>
                <Section title={t.settings.milestones} hint={t.settings.milestonesHint}>
                  <MilestoneFields
                    level="project"
                    rules={chain}
                    inherited={inherited}
                    origins={origins}
                    milestones={ruleChoices.milestones}
                    onlyUnavailable={onBuiltin && ruleChoices.milestones.length === 0 ? t.settings.milestonesNone : undefined}
                    text={text}
                    onEdit={editAll}
                    errorOf={errorOf}
                    marks={marks}
                  />
                  {choosable && (
                    <>
                      <SectionLabel>{t.components.title}</SectionLabel>
                      <ComponentRequiredSwitch fields={fields} />
                    </>
                  )}
                </Section>
                {onBuiltin ? (
                  <MilestoneTable project={project} saved={form.milestoneOrder ?? []} />
                ) : (
                  <MilestoneOrder project={project} milestones={state?.chain.projects[project]?.milestones ?? []} saved={form.milestoneOrder ?? []} />
                )}
                </>
              ),
            },
            ...(onBuiltin
              ? [
                  {
                    id: 'components',
                    title: t.components.tab,
                    dirty: changed(draft, componentKeys, same).length > 0,
                    undo: [{ scope: projectScope(project), keys: componentKeys }],
                    render: () => <ComponentList project={project} fields={fields} />,
                  },
                  {
                    id: 'labels',
                    title: t.labels.tab,
                    dirty: changed(draft, labelKeys, same).length > 0,
                    undo: [{ scope: projectScope(project), keys: labelKeys }],
                    render: () => <LabelList project={project} rules={chain} fields={fields} />,
                  },
                ]
              : []),
            ...(moves.tab === null || onBuiltin ? [] : [moves.tab]),
          ]}
          canSave={canSave && !moves.sending}
          failure={leftover ?? moves.failure}
          onSave={async () => (await save()) && moves.save()}
          onRevert={() => {
            const rules = statusesReset || text('tracker') !== saved.tracker ? RULE_KEYS.filter((key) => !STATUS_KEYS.includes(key)) : RULE_KEYS
            revert([...rules, ...labelKeys, ...componentKeys, ...(onBuiltin ? [] : ['componentRequired'])])
            moves.revert()
          }}
          onClose={() => {
            setConfiguring(false)
            openSourceTab('')
          }}
        />
      )}
    </>
  )
}
