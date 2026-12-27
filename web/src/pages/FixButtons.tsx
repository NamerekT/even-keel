import { useLocation, useNavigate } from 'react-router'
import { withAdd, withPlace } from '../accountAdd.js'
import { signPlan, withSignIn } from '../accountSignIn.js'
import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { useCommand } from '../live/useCommand.js'
import { issueLink, projectOfPath, projectPath, taskProject } from '../state.js'
import { launchPlace } from './launchChoice.js'
import { type NoticeFix, noticeFixOf } from './noticeFix.js'
import { cardAddress } from './OpenCard.js'
import { openTab, projectScope, SETTINGS_HASH, SHARED_SCOPE, SHARED_SETTINGS, sourceScope } from './settingsStore.js'
import type { EvenKeelState } from '../../../src/state.js'
import { linkedProfile } from './ProjectTracker.js'
import { profileGroup } from './ProfileRules.js'
import { taskFeed } from './settingsRows.js'
import { packagesPath } from '../tools/packageGroups.js'
import { GitOnButton } from './GitSwitch.js'
import { IdentityButton } from './IdentityDialog.js'
import { TakeOverButton } from './TakeOverButton.js'

/**
 * A button under a notice to the place it is fixed at; nothing where the page has none. `project` — the project it is
 * shown at; `onFixed` — what to do again once a fix done in place (a dialog over the page) is saved; `here` — the place
 * it is shown at, whose fix would lead nowhere.
 */
export function NoticeFixButton({ project, notice, onFixed, here }: { project: string | null; notice: Notice | null; onFixed?: () => void; here?: NoticeFix['to'] }) {
  const fix = noticeFixOf(notice)
  return fix === null || fix.to === here ? null : <FixButton project={project} fix={fix} onFixed={onFixed} />
}

export function FixButton({ project, fix, className = 'button button--small notice-fix', onFixed }: { project: string | null; fix: NoticeFix; className?: string; onFixed?: () => void }) {
  const go = useFix()
  const { state } = useLive()
  if (fix.to === 'identity') return <IdentityButton className={className} onSaved={onFixed} />
  if (fix.to === 'tracker') {
    const url = state === null ? null : issueLink(state.trackerUrls, fix.task)
    return url === null ? null : <a className={className} href={url} target="_blank" rel="noreferrer">{t.card.openIn(null)}</a>
  }
  if (fix.to === 'guide') return <a className={className} href={fix.href} target="_blank" rel="noreferrer">{t.fix.guide}</a>
  if (fix.to === 'resume') return project === null ? null : <ResumeButton project={project} className={className} />
  if (fix.to === 'addOn') return <AddOnButton machine={fix.machine} className={className} />
  if (fix.to === 'signIn') return <SignInButton fix={fix} className={className} />
  if (fix.to === 'gitOn') return project === null ? null : <GitOnButton state={state} project={project} className={className} />
  if (fix.to === 'takeOver') {
    return project === null ? null : <TakeOverButton project={project} owner={fix.owner} name={fix.name} machine={fix.machine} resume={fix.machine === undefined} className={className} />
  }
  if (fix.to === 'enableProfile') return <SendButton command="profiles/disable" bodies={[{ id: fix.profile, disabled: false }]} label={t.fix.enableProfile} className={className} />
  if (fix.to === 'stopChains') return <SendButton command="chain/stop" bodies={fix.projects.map((each) => ({ project: each }))} label={t.fix.stopChains(fix.projects.length)} className={className} />
  const own = fix.to === 'moves' || fix.to === 'packages' || fix.to === 'milestoneOrder'
  const target = fix.to === 'project' ? (fix.project ?? project) : own || fix.to === 'launch' ? project : null
  if ((fix.to === 'project' || own) && target === null) return null
  return (
    <button type="button" className={className} onClick={() => go(fix, target)}>
      {fixLabel(fix)}
    </button>
  )
}

/** What the button to a place in the settings or the accounts says. */
export function fixLabel(fix: Extract<NoticeFix, { to: 'accounts' | 'project' | 'shared' | 'moves' | 'packages' | 'milestoneOrder' | 'launch' }>): string {
  if (fix.to === 'launch') return t.fix.launch
  if (fix.to === 'milestoneOrder') return t.fix.milestoneOrder
  if (fix.to === 'moves') return t.fix.moves
  if (fix.to === 'packages') return t.fix.packages
  if (fix.to === 'accounts') return t.fix.accounts
  if (fix.to === 'project') return t.fix.project
  return fix.tab === 'trackers' || fix.tab === 'page' || fix.tab === 'signIn' || fix.tab === 'machines' ? t.fix[fix.tab] : t.fix.shared
}

/** Opens "Add account" over the page with the machine picked as the place it signs in (BTN-1308). */
export function AddOnButton({ machine, className, label = t.fix.addOn, disabled = false }: { machine: string; className: string; label?: string; disabled?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <button type="button" className={className} disabled={disabled} onClick={() => void navigate({ pathname: location.pathname, search: withPlace(withAdd(location.search, null), machine) }, { state: { adding: 1 } })}>
      {label}
    </button>
  )
}

/**
 * Opens the sign-in of the account the notice names (BTN-2560), a way that needs no answer started at once. What that
 * window can not do goes where it went before: "Add account" for a machine elsewhere, else the accounts page.
 */
function SignInButton({ fix, className }: { fix: Extract<NoticeFix, { to: 'signIn' }>; className: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { state } = useLive()
  const { to: _to, ...target } = fix
  if (state === null || signPlan(state, target) === null) {
    return target.machine !== undefined && target.machine !== state?.ownMachine
      ? <AddOnButton machine={target.machine} className={className} />
      : <button type="button" className={className} onClick={() => void navigate('/accounts')}>{t.fix.accounts}</button>
  }
  return (
    <button type="button" className={className} onClick={() => void navigate(
      { pathname: location.pathname, search: withSignIn(location.search, target), hash: location.hash }, { state: { adding: 1, start: true } },
    )}>
      {t.fix.signInAccount}
    </button>
  )
}

/** Resumes a chain paused on what is fixed outside the page: its next launch is the check that it is fixed. */
function ResumeButton({ project, className }: { project: string; className: string }) {
  const { send, sending } = useCommand()
  return (
    <button type="button" className={className} disabled={sending} onClick={() => void send('chain/resume', { project })}>
      {t.fix.resume}
    </button>
  )
}

/** A fix done by commands rather than a place: each body is sent in turn. */
function SendButton({ command, bodies, label, className }: { command: string; bodies: Record<string, unknown>[]; label: string; className: string }) {
  const { send, sending } = useCommand()
  const run = () => whilePressed(async () => {
    for (const body of bodies) if (!(await send(command, body))) return
  })
  return (
    <button type="button" className={className} disabled={sending} onClick={() => void run()}>
      {label}
    </button>
  )
}

/** Opens the place of a fix; `project` — the project of a fix in a project's settings, by its id or its key. */
export function useFix() {
  const location = useLocation()
  const navigate = useNavigate()
  const { state } = useLive()
  return function go(fix: Exclude<NoticeFix, { to: 'resume' | 'enableProfile' | 'stopChains' | 'gitOn' | 'identity' | 'takeOver' | 'guide' | 'signIn' }>, project: string | null): void {
    if (fix.to === 'launch') {
      const owner = project ?? taskProject(state, fix.task)
      const place = state === null ? 'project' : launchPlace(state, projectOfPath(state, owner).project, fix.task)
      if (place === 'task') return cardAddress(location, navigate).open(fix.task)
      return go(place === 'project' ? { to: 'project', tab: 'sessions' } : { to: 'shared', tab: 'launch' }, owner)
    }
    if (fix.to === 'accounts') return void navigate('/accounts')
    if (fix.to === 'tracker') return
    if (fix.to === 'shared') {
      openTab(SHARED_SCOPE, fix.tab)
      return void navigate('/settings')
    }
    if (project === null) return
    const id = state === null ? project : projectOfPath(state, project).project
    if (fix.to === 'packages') return void navigate(packagesPath(id, fix.plugin ?? null))
    if (fix.to === 'moves' && fix.level === 'profile') {
      openTab(SHARED_SCOPE, state === null ? 'rules' : (movesProfile(state, id, fix.task) ?? 'rules'))
      return void navigate('/settings')
    }
    // A source's own moves are in its window on the project's Tracker tab, a feed's too; the milestone order in the main tracker's.
    if (fix.to === 'milestoneOrder') openTab(sourceScope(id), 'milestones')
    openTab(projectScope(id), fix.to === 'project' ? fix.tab : 'tracker')
    navigate({ pathname: projectPath(id), hash: SETTINGS_HASH }, { state: SHARED_SETTINGS })
  }
}

/** The settings tab of the profile a task's source reads on: its feed's or the project's main tracker's. */
function movesProfile(state: EvenKeelState, project: string, task: string): string | undefined {
  const feed = taskFeed(state.config.feeds[project] ?? [], task)
  const kind = feed?.tracker ?? state.config.projects[project]?.tracker
  const profile = linkedProfile(state.profiles.profiles.filter((each) => each.kind === kind), feed?.id ?? project)
  return profile === undefined ? undefined : profileGroup(profile.id)
}
