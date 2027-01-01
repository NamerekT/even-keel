// `?chain=` states where ABC's lane waits or is paused, with no session to show for it.
import { notice } from '../../../src/notice/notice.js'
import type { ActiveChainView, EvenKeelState } from '../../../src/state.js'
import { setPaused } from './fakeCommands.js'
import { FAKE_PULL_READINESS } from './fakeConfig.js'
import { fakePackages } from './fakePackages.js'
import { withResetWait } from './fakeResets.js'
import { withTrustPause } from './fakeTrust.js'

/** A limit, a pause before a launch, a folder or slot wait, packages not ready, a CI wait. */
export function withLaneHold(state: EvenKeelState, params: URLSearchParams, active: ActiveChainView | undefined, asService: boolean): EvenKeelState {
  if (params.get('chain') === 'limit' && active) {
    state.chain.active = [{ ...active, current: null, limitUntil: new Date(Date.now() + 95 * 60_000).toISOString() }]
  }
  if (params.get('chain') === 'limitReset') state = withResetWait(state)
  if (params.get('chain') === 'modelWeek' && active) {
    const modelWeek = { model: 'Fable', until: new Date(Date.now() + 95 * 60_000).toISOString() }
    state.chain.active = [{ ...active, current: null, modelWeek }]
  }
  if (params.get('chain') === 'modelWeekUnknown' && active) {
    state.chain.active = [{ ...active, current: null, modelWeek: { model: 'Fable', until: null } }]
  }
  if (params.get('chain') === 'limitsUnread' && active) {
    const limitsWait = { account: 'global', next: new Date(Date.now() + 4 * 60_000).toISOString() }
    state.chain.active = [{ ...active, current: null, limitsWait }]
  }
  if (params.get('chain') === 'paused') state = setPaused(state, 'ABC', true)
  if (params.get('chain') === 'noBranch' && active) {
    const error = notice('git.noBranch', { project: active.project, branch: 'trunk', repo: 'D:/work/abc' })
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  if (params.get('chain') === 'landingForeign' && active) {
    const cause = notice('landing.foreign', { main: 'trunk' }, { detail: 'acee4b0 Hand edit on trunk\n5d1f0c2 Merge branch abc-7/task' })
    const error = notice('landing.refused', { task: 'ABC-5', main: 'trunk' }, { cause })
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  if ((params.get('chain') === 'folderTaken' || params.get('chain') === 'folderTakenGone') && active) {
    const error = notice('machines.folderTaken', { name: 'Example desktop', owner: 'machine-elsewhere' })
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  if (params.get('chain') === 'accountAbsent' && active) {
    const agent = params.get('agent') ?? 'claude'
    const error = notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: 'machine-1', name: 'Example laptop', agent })
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  // Signed out on the laptop, the folder of `&folder=` (`?machines=folders` has one of each way), or on the hub with `&on=hub` (BTN-2560).
  if (params.get('chain') === 'signedOut' && active) {
    const agent = params.get('agent') ?? 'claude'
    const hub = state.account.accounts.find((entry) => entry.agent === agent)
    // Signed out there too and no session of it mid-turn, so that nothing holds the sign-in.
    if (params.get('on') === 'hub' && hub !== undefined) {
      hub.needsLogin = true
      state.account.loginBlock = null
    }
    const error = params.get('on') === 'hub'
      ? notice('account.loginExpired', { account: hub?.status?.email ?? 'john.doe@example.com', agent, folder: hub?.key ?? 'global', paused: true })
      : notice('machines.accountSignedOut', { account: 'john.doe@example.com', machine: 'machine-1', name: 'Example laptop', agent, folder: params.get('folder') ?? 'john.doe@example.com', paused: true })
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  withTrustPause(state, params, asService)
  if ((params.get('chain') === 'slot' || params.get('chain') === 'slots') && active) {
    const several = params.get('chain') === 'slots'
    const detail = `M src/app.ts\n?? src/scratch.ts${several ? '\n M src/orders/checkout-form.ts\n M src/orders/totals.ts\nR  docs/old.md -> docs/new.md' : ''}`
    const dirty = notice('slot.dirty', { path: '.claude/worktrees/even-keel', full: 'D:/work/abc/.claude/worktrees/even-keel' }, { detail })
    const busy = notice('slot.busy', { path: '.claude/worktrees/even-keel-2', full: 'D:/work/abc/.claude/worktrees/even-keel-2', sessions: ['ABC-6 (0f1e2d3c)'] })
    const slotWait = { notice: notice('slot.waiting', { task: 'ABC-12' }, { items: several ? [dirty, busy] : [dirty] }), at: new Date().toISOString() }
    state.chain.active = [{ ...active, current: null, slotWait }]
  }
  if (params.get('chain') === 'folder' && active) {
    const slotWait = { notice: notice('folder.busy', { tasks: ['ABC-9'], task: 'ABC-12' }), at: new Date().toISOString() }
    state.chain.active = [{ ...active, current: null, slotWait }]
  }
  if (params.get('chain') === 'closing' && active) state.chain.active = [{ ...active, current: null, closing: 'ABC-4' }]
  const packageWaits: Record<string, string> = { packages: 'probing', packagesSilent: 'silent', gateway: 'gateway' }
  const packageWait = packageWaits[params.get('chain') ?? '']
  if (packageWait !== undefined && active) {
    state.packages = fakePackages(state.projects, packageWait)
    state.chain.active = [{ ...active, current: null }]
  }
  if (params.get('chain') === 'packagesPause' && active) {
    const error = notice('chain.packagesNotReady', { project: 'ABC', packages: ['forgejo'] })
    state.packages = fakePackages(state.projects, 'blocked')
    state.chain.active = [{ ...active, current: null, paused: true, error }]
  }
  const waits = { ci: {}, check: { local: true as const }, afterGreen: { after: true as const }, remoteFix: { by: 'DEMO' } }
  const wait = params.get('chain') ?? ''
  if (Object.hasOwn(waits, wait) && active) {
    const local = waits[wait as keyof typeof waits]
    const ciWait = { commit: '9f77142a5c0e3d1b7e6f4a2c8d9b0e1f2a3b4c5d', since: new Date(Date.now() - 4 * 60_000).toISOString(), ...local }
    state.chain.active = [{ ...active, current: null, ciWait }]
  }
  return state
}

/** The lane paused on PR mode or a tracker server, a postponed task, cleanup leftovers. */
export function withLaneTrouble(state: EvenKeelState, params: URLSearchParams): EvenKeelState {
  if (params.get('chain') === 'pushRejected') {
    const detail = [
      'remote: error: GH013: Repository rule violations found for refs/heads/abc-5/feature.',
      'remote: Review all repository rules at https://github.com/example/abc/rules?ref=refs%2Fheads%2Fabc-5%2Ffeature',
      'remote:',
      'remote: - Cannot update this protected ref.',
      'remote:',
      'To github.com:example/abc.git',
      ' ! [remote rejected] abc-5/feature -> abc-5/feature (push declined due to repository rule violations)',
      "error: failed to push some refs to 'github.com:example/abc.git'",
    ].join('\n')
    const cause = notice('review.pushFailed', { branch: 'abc-5/feature', remote: 'origin' }, { detail })
    const error = notice('review.notOpened', { task: 'ABC-5' }, { cause })
    state.chain.active = state.chain.active.map((each) => (each.project === 'ABC' ? { ...each, paused: true, error } : each))
  }
  if (params.get('chain') === 'pulls' || params.get('chain') === 'pullsRemote') {
    const cause = params.get('chain') === 'pulls' ? FAKE_PULL_READINESS['DEMO']! : notice('review.noRemote', { project: 'ABC' })
    const error = notice('review.notReady', { project: 'ABC' }, { cause })
    state.pullReadiness = { ...state.pullReadiness, ABC: cause }
    state.chain.active = state.chain.active.map((each) => (each.project === 'ABC' ? { ...each, current: null, paused: true, error } : each))
  }
  if (params.get('chain') === 'tracker' || params.get('chain') === 'trackerAdd') {
    const error = notice('chain.noTrackerMcp', { project: 'ABC', server: 'huly' })
    state.config.projects['ABC'] = { ...state.config.projects['ABC']!, brief: false }
    state.packages = fakePackages(state.projects, params.get('chain') === 'tracker' ? 'trackerAbc' : 'noTracker')
    state.chain.active = state.chain.active.map((each) => (each.project === 'ABC' ? { ...each, current: null, paused: true, error } : each))
  }
  return state
}
