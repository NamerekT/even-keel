import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import type { EvenKeelState, PackageCell, PackagesView, PackageView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { Inherit, Switch } from '../pages/settingsParts.js'
import { projectLabel } from '../state.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band, CommandBlock, EmptyState } from '../ui/blocks.js'
import { Glide } from '../ui/Glide.js'
import { Tipped } from '../ui/Tipped.js'
import { AddPackage, AddPlugin } from './AddPackage.js'
import { LogbookOfferDialog, useLogbookOffer } from './logbookOffer.js'
import { aboutPackage, PACKAGE_PARAM, projectGroups, projectIssues, type PackageIssue, type ProjectGroup } from './packageGroups.js'
import { BuiltInTag, GroupBox, IssueBands, PackageBrings, PackageLine, PackageSettings, problemTip, rowId } from './PackagesParts.js'
import { choiceLabel, choiceTip, passes, problemCommand, problemText, trackerDoubled, trackerPackage, type TrackerChoice } from './packageView.js'
import { useRowFocus } from './useRowFocus.js'
import '../pages/settings.css'
import { CloseIcon } from '../ui/icons.js'
import './addPackage.css'

const SCOPE = 'project'

interface Props {
  state: EvenKeelState
  project: string
  /** The plugin the add dialog opens on over the packages, from the address. */
  adding: string | null
  onAdded: () => void
  onClose: () => void
}

/**
 * A project's packages over its page (BTN-802): which packages of the catalog its chain sessions get, each with where the
 * value comes from, and the values of their settings for this project. Every change is sent at once, not through the
 * settings panel's draft.
 */
export function ProjectPackages({ state, project, adding, onAdded, onClose }: Props) {
  const view = state.packages
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const title = useId()
  const [open, setOpen] = useState<string | null>(null)
  const go = useRowFocus(SCOPE, setOpen)
  const label = projectLabel(state, project)
  const groups = projectGroups(view, project)
  const empty = groups.every((group) => group.packages.length === 0 && group.folded.length === 0)
  const issues = projectIssues(view, project)
  const [plugin, setPlugin] = useState<string | null>(null)
  // `add` in the address: a plugin the catalog already has, or one no marketplace offers, only drops it.
  const offered = adding !== null && view.available.some((each) => `${each.plugin}@${each.marketplace}` === adding)
  useEffect(() => {
    if (adding !== null && !offered) onAdded()
  }, [adding, offered, onAdded])

  // The add dialog goes over these only once they are open: opened first, it would end up under them.
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    setShown(true)
  }, [])

  const tracker = trackerPackage(view, project)
  const doubled = trackerDoubled(view, project)
  // The logbook's offer is asked once each time the packages open, before anything else (BTN-1783).
  const logbook = useLogbookOffer(state, project)
  const [asking, setAsking] = useState(true)
  const { send, sending } = useCommand()
  const pick = (choice: TrackerChoice) => (choice.plugin !== null ? setPlugin(choice.plugin) : void send('packages/project', { project, name: choice.name, choice: 'on' }))
  // The tasks server first where it serves the tracker, the tracker's own server beside it (BTN-874).
  const choices =
    tracker?.state === 'missing' && tracker.choices.length > 0 ? (
      <>
        {tracker.choices.map((choice) => (
          <Tipped key={choice.server} tip={choiceTip(choice)} inline>
            <button type="button" className="button button--small" disabled={sending} onClick={() => pick(choice)}>
              {choiceLabel(choice)}
            </button>
          </Tipped>
        ))}
      </>
    ) : null
  const fix = (issue: PackageIssue) => (issue.problem.kind === 'noTrackerMcp' && choices !== null ? choices : undefined)
  // Without the problem a missing tracker package is advice: the task still reaches the sessions in the prompt.
  const advice = tracker?.state === 'missing' && !tracker.problem && choices !== null ? tracker.choices.map((each) => each.server) : null

  return createPortal(
    <dialog
      ref={dialog}
      className="add-package add-package--wide"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={title} className="add-package__title">
            {t.packages.projectTitle(label)}
          </h2>
          <button type="button" className="panel__close" aria-label={t.packages.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body packages packages--project">
          <p className="packages__lead">{t.packages.projectHint}</p>
          <Glide>
            {view.gateway !== null && <Band tone="error">{say(view.gateway)}</Band>}
            <IssueBands issues={issues} go={go} action={fix} />
            {advice !== null && (
              <Band tone="note" action={choices}>
                {t.tools.trackerAdvice(advice)}
              </Band>
            )}
            {doubled !== null && (
              <Band
                tone="warn"
                action={
                  doubled.by === null ? undefined : (
                    <button type="button" className="button button--small" disabled={sending} onClick={() => void send('packages/project', { project, name: doubled.by, choice: 'off' })}>
                      {t.packages.trackerOff(doubled.also)}
                    </button>
                  )
                }
              >
                {t.packages.trackerDoubled(doubled.server, doubled.also)}
              </Band>
            )}
          </Glide>
          {empty ? (
            <EmptyState action={<AddPackage view={view} project={project} label={t.packages.addToProject} className="button" />}>{t.packages.projectNone}</EmptyState>
          ) : (
            groups.map((group) => (
              <ProjectGroupBox key={`${group.kind}:${group.marketplace ?? ''}`} group={group} view={view} project={project} open={open} setOpen={setOpen} issues={issues} />
            ))
          )}
        </div>
        <footer className="add-package__foot">
          {!empty && <AddPackage view={view} project={project} label={t.packages.addToProject} className="button" />}
          <span className="add-package__spacer" />
          <button type="button" className="button button--primary" onClick={onClose}>
            {t.packages.done}
          </button>
        </footer>
      </div>
      {shown && adding !== null && offered && <AddPlugin view={view} plugin={adding} project={project} onClose={onAdded} />}
      {plugin !== null && <AddPlugin view={view} plugin={plugin} project={project} onClose={() => setPlugin(null)} />}
      {shown && asking && logbook !== null && adding === null && plugin === null && (
        <LogbookOfferDialog
          project={project}
          offer={logbook}
          onPlugin={(name) => {
            setAsking(false)
            setPlugin(name)
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </dialog>,
    document.body,
  )
}

interface GroupProps {
  group: ProjectGroup
  view: PackagesView
  project: string
  open: string | null
  setOpen: (name: string | null) => void
  issues: PackageIssue[]
}

/** A group with the other trackers' plugins under "N more", unfolded on a press. */
function ProjectGroupBox({ group, view, project, open, setOpen, issues }: GroupProps) {
  // A group with nothing but folded plugins shows them: a box holding only "N more" says nothing.
  const [pressed, setUnfolded] = useState(false)
  const unfolded = pressed || group.packages.length === 0
  const shown = unfolded ? [...group.packages, ...group.folded] : group.packages
  // The pressed "N more" goes with the press: the focus moves to the first row it brought.
  const brought = useRef<string | null>(null)
  useEffect(() => {
    if (brought.current === null) return
    document.getElementById(rowId(SCOPE, brought.current))?.querySelector('button')?.focus({ preventScroll: true })
  }, [pressed])
  if (shown.length === 0 && group.folded.length === 0) return null
  const unfold = () => {
    brought.current = group.folded[0]!.name
    setUnfolded(true)
  }
  const foot =
    !unfolded && group.folded.length > 0 ? (
      <Tipped tip={t.packages.moreTip} inline>
        <button type="button" className="button button--small button--quiet packages__more" onClick={unfold}>
          {t.packages.more(group.folded.length)}
        </button>
      </Tipped>
    ) : undefined
  const cells = view.projects[project]?.cells ?? {}

  return (
    <GroupBox group={{ ...group, packages: shown }} count={group.packages.length + group.folded.length} column={t.packages.inProject} foot={foot}>
      {shown.map((pkg) => {
        const cell = cells[pkg.name]
        if (cell === undefined) return null
        return (
          <ProjectLine
            key={pkg.name}
            pkg={pkg}
            about={aboutPackage(pkg, view.marketplace?.name ?? null)}
            cell={cell}
            project={project}
            open={open === pkg.name}
            alert={issues.some((issue) => issue.name === pkg.name && !passes(issue.problem))}
            onToggle={() => setOpen(open === pkg.name ? null : pkg.name)}
          />
        )
      })}
    </GroupBox>
  )
}

interface LineProps {
  pkg: PackageView
  about: string | null
  cell: PackageCell
  project: string
  open: boolean
  alert: boolean
  onToggle: () => void
}

type Choice = PackageCell['choice']

function ProjectLine({ pkg, about, cell, project, open, alert, onToggle }: LineProps) {
  const { send, failure } = useCommand()
  const navigate = useNavigate()
  // The switch and the reset to the default write at once (`useOptimistic`): one key, the project's own choice.
  const held = useOptimistic<Choice>({ [pkg.name]: cell.choice }, (name, choice) => send('packages/project', { project, name, choice }))
  const choice = held.shown(pkg.name, cell.choice)
  const enabled = choice === cell.choice ? cell.enabled : choice === null ? pkg.default : choice === 'on'
  const choose = (next: Choice) => held.set(pkg.name, next)
  // A server still starting passes in seconds after every service start: a spinner by the switch, not a problem.
  const probing = cell.enabled && cell.problems.some((each) => each.kind === 'probing')
  const problems = cell.enabled ? cell.problems.filter((each) => each.kind !== 'probing') : []
  // It does not hold the chain, so it is not in the list above: only the lamp tells of it on a folded row.
  const noBrowser = problems.some((each) => each.kind === 'browser' && !passes(each))
  const aside = (
    <>
      {probing && (
        <Tipped className="packages__probing" tip={problemTip({ kind: 'probing' })} focusable inline>
          <span className="packages__spinner" role="img" aria-label={t.packages.problem.probing} />
        </Tipped>
      )}
      {pkg.builtIn ? (
        <BuiltInTag />
      ) : (
        <>
          <Inherit own={choice !== null} shared={pkg.default ? t.settings.on : t.settings.off} onReset={() => choose(null)} />
          <Tipped tip={pkg.offered === true ? t.packages.offeredProjectTip : null} off={pkg.offered !== true} inline>
            <Switch checked={enabled} busy={held.busy(pkg.name)} label={t.packages.onLabel(pkg.name)} onChange={(on) => choose(on ? 'on' : 'off')} />
          </Tipped>
        </>
      )}
    </>
  )

  return (
    <PackageLine pkg={pkg} about={about} id={rowId(SCOPE, pkg.name)} open={open} alert={alert || noBrowser} onToggle={onToggle} aside={aside}>
      {() => (
        <>
          <PackageBrings pkg={pkg} />
          {problems.length > 0 && (
            <ul className="packages__problems">
              {problems.map((problem) => {
                const command = problemCommand(problem)
                return (
                  <li key={JSON.stringify(problem)} className={passes(problem) ? 'packages__problem--passes' : undefined}>
                    <Tipped tip={problemTip(problem)} focusable inline>
                      {problemText(problem)}
                    </Tipped>
                    {command !== undefined && <CommandBlock command={command} className="packages__problem-command" />}
                  </li>
                )
              })}
            </ul>
          )}
          {pkg.offered !== true && <PackageSettings pkg={pkg} project={project} values={cell.own} />}
          <div className="packages__details-actions">
            <Tipped tip={t.packages.toCatalogTip} inline>
              <button type="button" className="button button--small" onClick={() => navigate(`/settings?${PACKAGE_PARAM}=${encodeURIComponent(pkg.name)}`)}>
                {t.packages.toCatalog}
              </button>
            </Tipped>
          </div>
          {failure !== null && <p className="packages__error">{say(failure)}</p>}
        </>
      )}
    </PackageLine>
  )
}
