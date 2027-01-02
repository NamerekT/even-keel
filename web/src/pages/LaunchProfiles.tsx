import { useState } from 'react'
import { NO_PROFILE, overProfile, type RunProfile } from '../../../src/sessions/profiles.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { projectLabel } from '../state.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { MoreMenu } from '../ui/MoreMenu.js'
import { pressKey, pressOwn } from '../ui/press.js'
import { runText } from '../ui/runLabel.js'
import { RunLabelTag } from '../ui/RunLabelTag.js'
import { Select } from '../ui/Select.js'
import { Tipped } from '../ui/Tipped.js'
import { Modal } from './ComponentDialogs.js'
import { placesOf, profilePlaces, type ProfilePlaces } from './launchChoice.js'
import { copyOf } from './profileDraft.js'
import { ProfileEditor, type ProfileTarget } from './ProfileEditor.js'
import { Field, Section } from './settingsParts.js'
import { useCommand } from '../live/useCommand.js'
import './componentList.css'
import './launch.css'

/** The launch profiles of the shared settings (BTN-2104): a row each, saved by its window at once, not with the form. */
export function LaunchProfiles({ state }: { state: EvenKeelState }) {
  const { profiles } = state.config
  const [target, setTarget] = useState<ProfileTarget | null>(null)
  const [removing, setRemoving] = useState<RunProfile | null>(null)
  const text = t.launch.table
  const runOf = (profile: RunProfile) => (profile.provider === null && profile.effort === null ? null : overProfile(profile, NO_PROFILE))
  const columns: DataColumn<RunProfile>[] = [
    {
      key: 'name',
      label: text.name,
      name: true,
      value: (profile) => profile.name,
      cell: (profile) => (
        <button {...pressKey} type="button" className="launch-profiles__name" title={profile.name} onClick={() => setTarget({ kind: 'edit', profile })}>
          {profile.name}
        </button>
      ),
    },
    {
      key: 'model',
      label: text.model,
      lead: true,
      value: (profile) => {
        const run = runOf(profile)
        return run === null ? null : runText(run)
      },
      cell: (profile) => {
        const run = runOf(profile)
        return run === null ? <span className="launch-profiles__none">{text.asAbove}</span> : <RunLabelTag run={run} />
      },
    },
    {
      key: 'used',
      label: text.used,
      lead: true,
      value: (profile) => placesOf(profilePlaces(profile.id, state)),
      cell: (profile) => <Used places={profilePlaces(profile.id, state)} state={state} />,
    },
    {
      key: 'actions',
      label: t.table.actions,
      actions: true,
      lead: true,
      value: () => null,
      cell: (profile) => (
        <MoreMenu
          quiet
          label={text.menu(profile.name)}
          items={[
            { label: text.edit, pick: () => setTarget({ kind: 'edit', profile }) },
            { label: text.copy, pick: () => setTarget({ kind: 'new', ...copyOf(profile, profiles) }) },
            { label: text.remove, danger: true, pick: () => setRemoving(profile) },
          ]}
        />
      ),
    },
  ]
  const { search, table } = useDataTable({
    rows: profiles,
    columns,
    rowKey: (profile) => profile.id,
    initial: { column: 'name', down: false },
    searchText: (profile) => [profile.name, runOf(profile) === null ? '' : runText(runOf(profile)!)].join('\n'),
    opens: () => true,
    // A model's tag is too wide for a third of a phone: it takes a line of its own under the name.
    line: (profile) => {
      const [name, model, used, actions] = columns.map((column) => column.cell(profile))
      return (
        <div className="launch-profiles__line">
          {name}
          {used}
          {actions}
          <div className="launch-profiles__model">{model}</div>
        </div>
      )
    },
  })
  return (
    <Section
      title={t.launch.profiles}
      className="launch-profiles"
      aside={
        <button type="button" className="button button--small" onClick={() => setTarget({ kind: 'new', name: '', fields: NO_PROFILE, agent: state.config.shared.provider })}>
          {text.add}
        </button>
      }
    >
      {profiles.length === 0 ? (
        <p className="placeholder">{text.empty}</p>
      ) : (
        <>
          {search}
          {table}
        </>
      )}
      {target !== null && <ProfileEditor target={target} onSaved={() => setTarget(null)} onClose={() => setTarget(null)} />}
      {removing !== null && <ProfileRemoval profile={removing} state={state} onClose={() => setRemoving(null)} />}
    </Section>
  )
}

type MachinePlace = ProfilePlaces['machines'][number]

const machineKey = ({ machine, project }: MachinePlace) => `${machine}/${project ?? ''}`

/** A machine's level by the machine's name, with the project it is of (BTN-2106). */
function machineText(state: EvenKeelState, { machine, project }: MachinePlace): string {
  const name = state.machineNames?.[machine] ?? machine
  return project === null ? t.launch.table.machine(name) : t.launch.table.projectOn(projectLabel(state, project), name)
}

/** How many levels name the profile; which ones — in the tip. */
function Used({ places, state }: { places: ProfilePlaces; state: EvenKeelState }) {
  const text = t.launch.table
  const count = placesOf(places)
  if (count === 0) return <span className="launch-profiles__none">{text.unused}</span>
  const onlyTasks = !places.shared && places.projects.length + places.machines.length === 0
  return (
    <Tipped
      inline
      tip={
        <>
          {places.shared && <span>{text.shared}</span>}
          {places.projects.map((project) => (
            <span key={project}>{projectLabel(state, project)}</span>
          ))}
          {places.machines.map((place) => (
            <span key={machineKey(place)}>{machineText(state, place)}</span>
          ))}
          {places.tasks.length > 0 && <span>{t.common.taskKeys(places.tasks)}</span>}
        </>
      }
    >
      <span {...pressOwn} className="launch-profiles__used" tabIndex={0}>
        {onlyTasks ? text.tasks(count) : text.places(count)}
      </span>
    </Tipped>
  )
}

/** Deleting a profile: what stands on it goes to another one, or to what the level above says. */
function ProfileRemoval({ profile, state, onClose }: { profile: RunProfile; state: EvenKeelState; onClose: () => void }) {
  const { send, sending, failure } = useCommand()
  const [by, setBy] = useState('')
  const places = profilePlaces(profile.id, state)
  const used = placesOf(places) > 0
  const text = t.launch.removal
  const remove = async () => {
    if (!sending && (await send('launch/remove', { id: profile.id, by: by === '' ? null : by }))) onClose()
  }
  return (
    <Modal
      title={text.title(profile.name)}
      onClose={onClose}
      onSubmit={() => void remove()}
      failure={failure}
      busy={sending}
      foot={
        <>
          <span className="add-package__spacer" />
          <button type="button" className="button" disabled={sending} onClick={onClose}>
            {text.cancel}
          </button>
          <button type="submit" className="button button--danger" disabled={sending}>
            {text.remove}
          </button>
        </>
      }
    >
      <p className="profile-dialog__lead">{used ? text.used(places.shared, places.projects.length, new Set(places.machines.map((each) => each.machine)).size, places.tasks.length) : text.unused}</p>
      {places.projects.length + places.machines.length + places.tasks.length > 0 && (
        <span className="profile-dialog__keys">
          {places.projects.map((project) => (
            <span key={project} className="tag">
              {projectLabel(state, project)}
            </span>
          ))}
          {places.machines.map((place) => (
            <span key={machineKey(place)} className="tag">
              {machineText(state, place)}
            </span>
          ))}
          {places.tasks.map((task) => (
            <span key={task} className="tag profile-dialog__key">
              {task}
            </span>
          ))}
        </span>
      )}
      {used && (
        <Field
          className="settings__field"
          label={text.by}
          hint={text.byHint}
          htmlFor="profile-by"
          control={
            <Select
              id="profile-by"
              className="settings__text"
              value={by}
              options={[{ value: '', label: text.inherit }, ...state.config.profiles.filter((each) => each.id !== profile.id).map((each) => ({ value: each.id, label: each.name }))]}
              onChange={setBy}
            />
          }
        />
      )}
    </Modal>
  )
}
