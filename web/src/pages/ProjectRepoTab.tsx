import { useState } from 'react'
import { Link } from 'react-router'
import type { BranchDrift, ConfigView, EvenKeelState, ProjectForm, RepoBranches } from '../../../src/state.js'
import { sayAtField, t } from '../i18n/index.js'
import { machinePath } from '../machineColor.js'
import { PROJECT_SLOTS, projectLabel } from '../state.js'
import { CommandBlock } from '../ui/blocks.js'
import { Fold } from '../ui/Fold.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { seriesStyle } from '../ui/series.js'
import { BadgeButton } from './BadgeButton.js'
import { BranchDriftBand, BranchField, branchStrip } from './BranchField.js'
import { GitOnSection } from './GitSwitch.js'
import { poolShown, usePool } from './ProjectMachinesTab.js'
import { ProjectName } from './ProjectName.js'
import { ProjectRemove } from './ProjectRemove.js'
import type { PanelFields } from './projectSettingsFields.js'
import { Field, FieldHead, fieldId, Section, SwitchField, wholeOf } from './settingsParts.js'

/** The "Repository" tab of the project settings panel. */
export function ProjectRepoTab({
  fields,
  project,
  form,
  state,
  config,
  branches,
  branchesReading,
  drift,
}: {
  fields: PanelFields
  project: string
  form: ProjectForm
  state: EvenKeelState | null
  config: ConfigView
  branches: RepoBranches | null
  branchesReading: boolean
  drift: BranchDrift | undefined
}) {
  const { text, on, edit, marks, errorOf, notes, input, pick, number } = fields
  const branchError = errorOf('branch')
  // A release project merges into a main one of its own repository, never into another release project. Until the
  // remotes are read, every main project is offered: the save checks it.
  const kin = state?.sameRepository[project]
  const mainProjects = Object.entries(config.projects).flatMap(([key, each]) =>
    key !== project && each.mergeInto === null && (kin === undefined || kin.includes(key)) ? [key] : [],
  )
  if (!form.git) return <PlainRepoTab fields={fields} project={project} form={form} state={state} />
  return (
    <>
      <Section title={t.settings.sections.repository}>
        {poolShown(state) ? <RepoField fields={fields} project={project} form={form} /> : input('repo', t.settings.repo, t.settings.repoHint)}
        <Field
          className={marks.box('branch')}
          label={t.settings.branch}
          hint={t.settings.branchHint}
          htmlFor={fieldId('branch')}
          mark={marks.note('branch')}
          control={
            <BranchField id={fieldId('branch')} value={text('branch')} repo={branches} loading={branchesReading} placeholder="main" invalid={errorOf('branch') !== null} onChange={(value) => edit('branch', value)} line={branchError !== null ? { tone: 'error', text: sayAtField(branchError) } : text('branch').trim() !== form.branch ? branchStrip(branches, undefined, text('branch')) : null} />
          }
        >
          {drift !== undefined && <BranchDriftBand project={project} drift={drift} />}
        </Field>
        {input('changelog', t.settings.changelog, t.settings.changelogHint, 'CHANGELOG.md')}
        <PriorityField fields={fields} />
        <WaitField fields={fields} />
        <SwitchField
          className={marks.box('testProject')}
          label={t.settings.testProject}
          hint={t.settings.testProjectHint}
          checked={on('testProject')}
          mark={marks.note('testProject')}
          onChange={(checked) => edit('testProject', checked)}
        >
          {notes('testProject')}
        </SwitchField>
        <Field
          className={marks.box('slot')}
          label={t.settings.slot}
          hint={t.settings.slotHint}
          htmlFor={fieldId('slot')}
          mark={marks.note('slot')}
          width="number"
          control={number('slot', text('slot'), wholeOf(text('slot'), 0) === undefined || errorOf('slot') !== null, (value) => edit('slot', value))}
          error={errorOf('slot')}
        />
        {pick('mergeInto', t.settings.mergeInto, t.settings.mergeIntoHint, [
          { value: '', label: t.settings.mergeIntoNone },
          ...mainProjects.map((key) => ({ value: key, label: projectLabel(state, key) })),
          ...(text('mergeInto') !== '' && !mainProjects.includes(text('mergeInto'))
            ? [{ value: text('mergeInto'), label: projectLabel(state, text('mergeInto')) }]
            : []),
        ])}
        {text('mergeInto') !== '' && (
          <SwitchField
            className={marks.box('carryAgent')}
            label={t.settings.carryAgent}
            hint={t.settings.carryAgentHint}
            checked={on('carryAgent')}
            mark={marks.note('carryAgent')}
            onChange={(checked) => edit('carryAgent', checked)}
          >
            {notes('carryAgent')}
          </SwitchField>
        )}
        <NameField project={project} form={form} />
        <ColorField fields={fields} />
      </Section>
      <BadgeButton project={project} badge={form.badge} />
      <ProjectRemove project={project} />
    </>
  )
}

/**
 * The project's folder where the hub has machines elsewhere: of a project the hub has no folder of (BTN-2466), the
 * folder on its main machine, the hub's own path under a fold.
 */
function RepoField({ fields, project, form }: { fields: PanelFields; project: string; form: ProjectForm }) {
  const { text, errorOf, input } = fields
  const home = usePool(project).pool?.home
  const [open, setOpen] = useState(false)
  if (home === undefined) return input('repo', t.settings.repo, t.settings.repoHint)
  const texts = t.settings.repoAway
  return (
    <div className="settings__field">
      <FieldHead label={t.settings.repo} hint={texts.hint} />
      <Link to={machinePath(home.id)} className="pool__link">
        <MachineMark id={home.id} />
        <span className="pool__label">{home.name}</span>
      </Link>
      <CommandBlock command={home.folder} copyLabel={t.common.copyPath} />
      <Fold summary={texts.open} open={open || text('repo') !== form.repo || errorOf('repo') !== null} onOpenChange={setOpen}>
        {input('repo', texts.here, texts.hereHint)}
      </Fold>
    </div>
  )
}

/** The name is no draft field: it saves at once, as in the head, where a touch screen has no "Add a name" (BTN-1042). */
function NameField({ project, form }: { project: string; form: ProjectForm }) {
  return <Field className="settings__field" label={t.project.name} hint={t.project.nameHint} control={<ProjectName project={project} form={form} />} />
}

/**
 * The tab of a project without git: the mode and the folder are read, not edited — "Turn on git" switches the mode
 * (BTN-884) — and the slots are shown off with the reason, so that nothing is ignored in silence.
 */
function PlainRepoTab({ fields, project, form, state }: { fields: PanelFields; project: string; form: ProjectForm; state: EvenKeelState | null }) {
  const { on, edit, marks, notes } = fields
  const text = t.settings.plain
  return (
    <>
      <Section title={text.section}>
        <Field className="settings__field" label={text.mode} hint={text.modeHint} width="fit" control={<span>{text.modeValue}</span>} />
        <div className="settings__field">
          <FieldHead label={text.folder} hint={text.folderHint} />
          <CommandBlock command={form.repo} copyLabel={t.common.copyPath} />
        </div>
        <PriorityField fields={fields} />
        <WaitField fields={fields} />
        <SwitchField
          className={marks.box('testProject')}
          label={t.settings.testProject}
          hint={t.settings.testProjectHint}
          checked={on('testProject')}
          mark={marks.note('testProject')}
          onChange={(checked) => edit('testProject', checked)}
        >
          {notes('testProject')}
        </SwitchField>
        <Field className="settings__field" label={t.settings.slot} hint={text.slotHint} width="fit" control={<span>{text.slotValue}</span>} />
        <NameField project={project} form={form} />
        <ColorField fields={fields} />
      </Section>
      <GitOnSection state={state} project={project} />
      <BadgeButton project={project} badge={form.badge} />
      <ProjectRemove project={project} />
    </>
  )
}

function PriorityField({ fields }: { fields: PanelFields }) {
  const { text, edit, marks, errorOf, number } = fields
  return (
    <Field
      className={marks.box('priority')}
      label={t.settings.priority}
      hint={t.settings.priorityHint}
      htmlFor={fieldId('priority')}
      mark={marks.note('priority')}
      width="number"
      control={number('priority', text('priority'), wholeOf(text('priority'), 0) === undefined || errorOf('priority') !== null, (value) => edit('priority', value))}
      error={errorOf('priority')}
    />
  )
}

/** "Wait for new tasks" (BTN-2666), marked as a preview. */
function WaitField({ fields }: { fields: PanelFields }) {
  const { on, edit, marks, notes } = fields
  return (
    <SwitchField
      className={marks.box('waitForTasks')}
      label={t.settings.waitForTasks}
      hint={t.settings.waitForTasksHint}
      checked={on('waitForTasks')}
      mark={
        <>
          <span className="tag">{t.settings.waitForTasksPreview}</span>
          {marks.note('waitForTasks')}
        </>
      }
      onChange={(checked) => edit('waitForTasks', checked)}
    >
      {notes('waitForTasks')}
    </SwitchField>
  )
}

function ColorField({ fields }: { fields: PanelFields }) {
  const { text, edit, marks, notes } = fields
  return (
    <div className={marks.box('color')}>
      <FieldHead label={t.settings.color} hint={t.settings.colorHint} mark={marks.note('color')} />
      <div className="settings__colors" role="radiogroup" aria-label={t.settings.color}>
        {Array.from({ length: PROJECT_SLOTS }, (_, index) => String(index + 1)).map((color) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={text('color') === color}
            aria-label={t.settings.colorSlot(Number(color))}
            className={text('color') === color ? 'settings__color settings__color--on' : 'settings__color'}
            style={seriesStyle(Number(color))}
            onClick={() => edit('color', color)}
          />
        ))}
      </div>
      {notes('color')}
    </div>
  )
}
