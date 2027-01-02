import { Fold, FoldList, FoldPresence } from '../ui/Fold.js'
import { useState } from 'react'
import { ProtectionWarnings, protectionShown } from './ProtectionWarnings.js'
import { errorMark, kindShown, noticeId, notDismissed, NoticeButtons } from '../layout/NoticeButtons.js'
import { Link } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { completionNotices, moveNotices } from '../completion.js'
import { openToAllSources, type OpenSource } from '../openToAll.js'
import { templateLabels, type TemplateLabel } from '../templateHits.js'
import { openTab, projectScope, SETTINGS_HASH, sourceScope } from './settingsStore.js'
import { useCommand } from '../live/useCommand.js'
import { activeChain, chainStatus, projectLabel, projectPath } from '../state.js'
import { Band, FoldBand } from '../ui/blocks.js'
import { ProjectLinks, Said, SaidLines } from '../ui/ProjectLinks.js'
import { BranchDriftBand } from './BranchField.js'
import { GitFoundBand } from './GitFoundBand.js'
import { gitFoundNotice } from './gitFound.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { FixButton, NoticeFixButton } from './FixButtons.js'
import { offProfile } from './profileOff.js'
import { LimitResetBand, resetHoldShown } from './LimitResetBand.js'
import { PullFixButton } from './PullButtons.js'
import { TrackerFixButtons } from './TrackerFixButtons.js'
import { UntrustedCommands } from './TrustCommands.js'
import { forwardTone, projectErrors, warningCards } from './noticeGroups.js'
import './projectNotices.css'

export function ProjectNotices({ state, project, rows, settingsOpen = false }: { state: EvenKeelState; project: string; rows: string[]; settingsOpen?: boolean }) {
  const { send, failure } = useCommand()
  const [dismissing, setDismissing] = useState(false)
  const { cards } = useMachineFilter()
  const warned = warningCards(state.chain.leftovers[project] ?? [], rows)
  const tasks = warned.map((card) => card.task)
  const cleanups = warned.filter((card) => card.afterGreen === null).map((card) => card.task)
  const commits = warned.flatMap((card) => card.afterGreen ?? [])
  const tone = forwardTone(state.forwards[project])
  const count = tasks.length + (tone !== null && tone !== 'error' ? 1 : 0)
  const errors = [...projectErrors(state.chain.projects[project]?.error ?? null, chainStatus(state.chain, project)), ...completionNotices(state, project), ...moveNotices(state, project)]
    .filter((error) => notDismissed(state, errorMark(error.code, project), JSON.stringify(error)))
  const summary = [
    ...(cleanups.length > 0 ? [t.project.cleanupSummary(firstThree(cleanups))] : []),
    ...(commits.length > 0 ? [t.project.afterGreenSummary(firstThree(commits))] : []),
    ...(tone !== null && tone !== 'error' ? [forwardSummary(state, project)] : []),
  ]
  const dismissAll = async () => {
    setDismissing(true)
    try {
      for (const task of tasks) if (!(await send('chain/dismiss', { project, task }))) break
    } finally {
      setDismissing(false)
    }
  }
  const warnings = (
    <>
      <Leftovers state={state} project={project} rows={rows} busy={dismissing} />
      <FoldPresence>{tone !== null && tone !== 'error' ? <Forward state={state} project={project} /> : null}</FoldPresence>
    </>
  )
  // The open settings show the drift under the main branch field: the card leaves it to them.
  const drift = settingsOpen ? undefined : driftShown(state, project)
  const found = gitFoundNotice(state, project) !== null
  const open = openToAllSources(state, project)
  const labels = templateLabels(state, project)
  const reset = resetHoldShown(state, project, cards)
  const off = offProfile(state, project)
  const shown = off !== null || reset !== null || drift !== undefined || errors.length > 0 || tone !== null || count > 0 || failure !== null || found || protectionShown(state, project) || open.length > 0 || labels.length > 0
  return (
    <FoldPresence>{shown ? <div className="project-notices">
      <FoldPresence>{off !== null ? <ProfileOff project={project} off={off} /> : null}</FoldPresence>
      <ProtectionWarnings state={state} project={project} />
      <TemplateLabels project={project} labels={labels} />
      <OpenToAll project={project} sources={open} />
      <FoldPresence>{reset !== null ? <LimitResetBand state={state} project={project} hold={reset} /> : null}</FoldPresence>
      <FoldPresence>{found ? <GitFoundBand state={state} project={project} /> : null}</FoldPresence>
      <FoldPresence>{drift !== undefined ? <BranchDriftBand project={project} drift={drift} closable /> : null}</FoldPresence>
      <FoldList items={errors.map((error, index) => ({
        key: `${error.code}-${index}`, children:
          <Band tone="error" action={
            <>
              <NoticeFixButton project={project} notice={error} />
              <PullFixButton state={state} project={project} error={error} />
              <TrackerFixButtons state={state} project={project} error={error} />
              <NoticeButtons stamps={{ [errorMark(error.code, project)]: JSON.stringify(error) }} small />
            </>
          }>
            <SaidLines notice={error} />
            <UntrustedCommands notice={error} />
          </Band>
      }))} />
      <FoldPresence>{tone === 'error' ? <Forward state={state} project={project} /> : null}</FoldPresence>
      <FoldPresence>{count > 1 ? (
        <FoldBand
          title={t.project.warnings(count)}
          summary={summary}
          action={tasks.length > 1 ? (
            <button type="button" className="button button--small" disabled={dismissing} aria-busy={dismissing || undefined} onClick={() => void dismissAll()}>
              {t.project.dismissAll}
            </button>
          ) : undefined}
        >
          {warnings}
        </FoldBand>
      ) : null}</FoldPresence>
      <FoldPresence>{count <= 1 ? warnings : null}</FoldPresence>
      <FoldPresence>{failure !== null ? <Band tone="error">{say(failure)}</Band> : null}</FoldPresence>
    </div> : null}</FoldPresence>
  )
}

/**
 * A public repository a source takes tasks from without a label (BTN-1134): it stays while the tracker says so, with no
 * "Got it", since only the rules turn it off. "Rules" opens the tracker tab, and the source's rules on it: the main
 * tracker's or the feed's window.
 */
function OpenToAll({ project, sources }: { project: string; sources: OpenSource[] }) {
  const toRules = (source: OpenSource) => {
    openTab(sourceScope(source.reader), 'rules')
    openTab(projectScope(project), 'tracker')
  }
  return <FoldList items={sources.map((source) => ({
    key: `open-${source.reader}`, children:
      <Band tone="note" action={
        <Link className="button button--small" to={{ pathname: projectPath(project), hash: SETTINGS_HASH }} onClick={() => toRules(source)}>{t.project.openToAllRules}</Link>
      }>
        {t.project.openToAll(source.place)}
      </Band>
  }))} />
}

/**
 * A label the project trusts that an issue template puts on (BTN-1130): it stays while the templates or the label say
 * so, with no "Got it". A source's opens its rules, the intake's the tracker tab with the intake field.
 */
function TemplateLabels({ project, labels }: { project: string; labels: TemplateLabel[] }) {
  const toFix = (hit: TemplateLabel) => {
    if (hit.reader !== null) openTab(sourceScope(hit.reader), 'rules')
    openTab(projectScope(project), 'tracker')
  }
  return <FoldList items={labels.map((hit) => ({
    key: `template-${hit.reader ?? 'intake'}-${hit.label}`, children:
      <Band tone="warn" action={
        <Link className="button button--small" to={{ pathname: projectPath(project), hash: SETTINGS_HASH }} onClick={() => toFix(hit)}>
          {hit.reader === null ? t.project.templateLabelSettings : t.project.openToAllRules}
        </Link>
      }>
        {hit.place === null ? t.project.templateIntakeLabel(hit.label, hit.templates) : t.project.templateRequiredLabel(hit.label, hit.templates, hit.place, hit.membersOnly === true)}
      </Band>
  }))} />
}

/** The project or a feed of it runs on a turned-off profile (BTN-830): its tasks stand until the profile is on again. */
function ProfileOff({ project, off }: { project: string; off: { id: string; name: string } }) {
  return (
    <Band tone="note" action={<FixButton project={project} fix={{ to: 'enableProfile', profile: off.id }} />}>
      {t.project.profileOff(off.name)}
    </Band>
  )
}

/** The main checkout on another branch, unless turned off or closed while it said the same (BTN-759). */
function driftShown(state: EvenKeelState, project: string) {
  const drift = state.branchDrift[project]
  if (drift === undefined || !kindShown(state, 'branch.drift', project)) return undefined
  return notDismissed(state, noticeId('branch.drift', project), JSON.stringify(drift)) ? drift : undefined
}

const firstThree = (names: string[]) => names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '')

function forwardSummary(state: EvenKeelState, project: string): string {
  const forward = state.forwards[project]!
  const into = projectLabel(state, forward.into)
  if ((forward.behind ?? 0) === 0) return t.project.forwardPushFailed(into)
  if (forward.agent !== undefined) {
    return activeChain(state.chain, forward.into)?.current?.task === forward.agent
      ? t.project.forwardAgent(into) : t.project.forwardAgentAsked(into)
  }
  return t.project.forwardWaits(forward.behind ?? 0, into)
}

/**
 * A release project's commits that wait to go into the project it merges into, why, and "Carry now" (BTN-172); a
 * conflict is one line with "Resolve with the agent" and its files and git's output folded, and while the agent's
 * session is asked for, a line that leads to its row (BTN-369).
 */
function Forward({ state, project }: { state: EvenKeelState; project: string }) {
  const { send, sending, failure } = useCommand()
  const forward = state.forwards[project]
  const push = forward?.last?.push ?? null
  if (forward === undefined || ((forward.behind ?? 0) === 0 && push === null)) return null
  const waiting = (forward.behind ?? 0) > 0
  const conflict = waiting && forward.held && forward.hold?.code === 'forward.conflict' ? forward.hold : null

  if (waiting && forward.agent !== undefined) {
    const running = activeChain(state.chain, forward.into)?.current?.task === forward.agent
    return (
      <div className="leftovers">
        <Band
          tone="note"
          className="forward__agent"
          action={
            <Link to={{ pathname: projectPath(forward.into), hash: forward.agent }} className="button button--small">
              {t.project.forwardAgentOpen}
            </Link>
          }
        >
          <span>
            <ProjectLinks text={running ? t.project.forwardAgent(forward.into) : t.project.forwardAgentAsked(forward.into)} />
          </span>
        </Band>
      </div>
    )
  }

  if (conflict !== null) {
    const { files } = conflict.params
    return (
      <div className="leftovers">
        <Band
          tone="error"
          action={
            <button type="button" className="button button--primary" disabled={sending} onClick={() => void send('forward/resolve', { project })}>
              {t.project.forwardResolve}
            </button>
          }
        >
          <strong>
            <ProjectLinks text={t.project.forwardConflict(forward.behind ?? 0, project, forward.into, files.length)} />
          </strong>
          <Fold className="forward__more" summary={<>{t.project.forwardMore}</>}>
            {() => (
              <>
                <ul className="forward__files">
                  {files.map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                </ul>{conflict.detail !== undefined && conflict.detail.trim() !== '' && <pre className="forward__output">{conflict.detail.trim()}</pre>}
              </>
            )}
          </Fold>
        </Band>
        {failure !== null && <p className="project__error">{say(failure)}</p>}
      </div>
    )
  }

  return (
    <div className="leftovers">
      <div className={waiting && forward.held ? 'notice notice--error leftovers__item' : 'notice notice--warn leftovers__item'}>
        <div className="leftovers__text">
          <strong>
            <ProjectLinks text={waiting ? t.project.forwardWaits(forward.behind ?? 0, forward.into) : t.project.forwardPushFailed(forward.into)} />
          </strong>
          {forward.hold !== null && (
            <p className="leftovers__line">
              <Said notice={forward.hold} />
            </p>
          )}
          <NoticeFixButton project={project} notice={forward.hold} />
          {!waiting && push !== null && (
            <p className="leftovers__line">
              <Said notice={push} />
            </p>
          )}
        </div>
        {waiting && (
          <button type="button" className="button" disabled={sending} onClick={() => void send('forward/carry', { project })}>
            {t.project.forwardNow}
          </button>
        )}
      </div>
      {failure !== null && <p className="project__error">{say(failure)}</p>}
    </div>
  )
}

/** A task whose chain row shows what its cleanup left, `rows`, is told of there, with its own "Done" (BTN-332). */
function Leftovers({ state, project, rows, busy }: { state: EvenKeelState; project: string; rows: string[]; busy: boolean }) {
  const { send, sending, failure } = useCommand()

  return (
    <div className="leftovers">
      <FoldList items={warningCards(state.chain.leftovers[project] ?? [], rows).map(({ task, afterGreen, leftovers }) => ({ key: task, children:
        <div className="notice notice--warn leftovers__item">
          <div className="leftovers__text">
            <strong>{afterGreen === null ? t.project.leftover(task) : t.project.afterGreen(afterGreen)}</strong>
            {leftovers.map((each, index) => (
              <p key={index} className="leftovers__line">
                <Said notice={each.notice} />
              </p>
            ))}
          </div>
          <button type="button" className="button" disabled={sending || busy} onClick={() => void send('chain/dismiss', { project, task })}>
            {t.project.dismiss}
          </button>
        </div>
      }))} />
      {failure !== null && <p className="project__error">{say(failure)}</p>}
    </div>
  )
}
