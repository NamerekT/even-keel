import { describe, expect, it } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import { addFolderOf, fieldFixOf, noticeFixOf } from './noticeFix.js'

describe('addFolderOf (BTN-2126)', () => {
  const command = 'even-keel folders add /srv/shop'
  const outside = notice('pool.outside', { folder: '/srv/shop', root: '/home/example/projects', command })

  it('takes the command that adds the folder, from the refusal, its reasons or its cause', () => {
    expect(addFolderOf(outside)).toBe(command)
    expect(addFolderOf({ code: 'machines.folderMain', params: { folder: '/srv' }, items: [outside] })).toBe(command)
    expect(addFolderOf({ code: 'machines.folderMain', params: { folder: '/srv' }, cause: outside })).toBe(command)
  })

  it("has none from a machine older than the list, nor for another notice's command", () => {
    expect(addFolderOf(notice('pool.outside', { folder: '/srv/shop', root: '/home/example/projects' }))).toBeNull()
    expect(addFolderOf(notice('git.remoteHostKey', { remote: 'x', host: 'x', command: 'ssh -T x' }))).toBeNull()
    expect(addFolderOf(null)).toBeNull()
  })
})

describe('noticeFixOf', () => {
  it('turns on a turned-off profile and stops the chains that keep one on (BTN-830)', () => {
    expect(noticeFixOf(notice('profiles.disabled', { profile: 'GitLab · bench', id: 'p-1', project: 'GLP' }))).toEqual({ to: 'enableProfile', profile: 'p-1' })
    const running = notice('profiles.chainsRunning', { profile: 'GitLab · bench', chains: 'GLP, Second', projects: 'id-1,id-2' })
    expect(noticeFixOf(running)).toEqual({ to: 'stopChains', projects: ['id-1', 'id-2'] })
  })
  it('sends what a dictation service refused to the settings of dictation (BTN-2379)', () => {
    const dictation = { to: 'shared', tab: 'dictation' }
    for (const code of ['dictation.off', 'dictation.liveKey', 'dictation.refusedKey'] as const) expect(noticeFixOf(notice(code, {}))).toEqual(dictation)
  })
  it('stops the chains that keep the active account from signing in again (BTN-1731)', () => {
    expect(noticeFixOf(notice('account.renewChainsRunning', { projects: ['id-1'] }))).toEqual({ to: 'stopChains', projects: ['id-1'] })
  })
  it('links a machine whose stream a proxy holds to the guide’s "Behind a proxy" (BTN-1844)', () => {
    expect(noticeFixOf(notice('machines.buffered', { name: 'srv' }))).toEqual({ to: 'guide', href: expect.stringContaining('/docs/hub-machine/#behind-a-proxy') })
  })
  it('opens the merged task refused by its tracker', () => {
    expect(noticeFixOf(notice('tracker.completeRefused', { task: 'ABC-1' }))).toEqual({ to: 'tracker', task: 'ABC-1' })
  })
  it('sends a status move to the setting it was chosen at: the profile or the source', () => {
    expect(noticeFixOf(notice('tracker.completeRefused', { task: 'ABC-1', status: 'Closed', level: 'source' }))).toEqual({ to: 'moves', level: 'source', task: 'ABC-1' })
    expect(noticeFixOf(notice('statusMove.notDone', { task: 'ABC-1', status: 'Closed', level: 'profile' }))).toEqual({ to: 'moves', level: 'profile', task: 'ABC-1' })
    const refused = notice('statusMove.refused', { task: 'ABC-2', status: 'In Progress', setting: 'start', level: 'profile' })
    expect(noticeFixOf(refused)).toEqual({ to: 'moves', level: 'profile', task: 'ABC-2' })
    expect(noticeFixOf(notice('statusMove.outside', { task: 'ABC-2', status: 'Backlog', setting: 'review', level: 'source' }))).toEqual({ to: 'moves', level: 'source', task: 'ABC-2' })
  })
  it('sends a blocker against the milestone order to "Milestone order" of the tracker window (BTN-792)', () => {
    expect(noticeFixOf(notice('order.later', { task: 'ABC-1', milestone: 'v0.1', blocker: 'ABC-2', blockerMilestone: 'v0.2' }))).toEqual({ to: 'milestoneOrder' })
    expect(noticeFixOf(notice('order.against', { path: 'ABC-1 → ABC-2' }))).toEqual({ to: 'milestoneOrder' })
  })
  it('sends a wrong main branch to the repository tab of the project', () => {
    expect(noticeFixOf(notice('git.noBranch', { project: 'ABC', branch: 'dev', repo: 'D:/abc' }))).toEqual({ to: 'project', tab: 'repo' })
    expect(noticeFixOf(notice('forward.foreign', { from: 'ABC', into: 'ABD' }))).toEqual({ to: 'project', tab: 'repo' })
  })

  it('resumes a chain stopped on git gone from the machine, and asks git’s name and e-mail in a dialog over the page (BTN-1094)', () => {
    expect(noticeFixOf(notice('git.missing', {}))).toEqual({ to: 'resume' })
    expect(noticeFixOf(notice('git.noIdentity', {}))).toEqual({ to: 'identity' })
  })

  it('takes over a folder another machine’s mark holds from the machine its refusal named (BTN-1261)', () => {
    const taken = notice('machines.folderTaken', { name: 'Example desktop', owner: 'machine-elsewhere' })
    expect(noticeFixOf(taken)).toEqual({ to: 'takeOver', owner: 'machine-elsewhere', name: 'Example desktop' })
    expect(noticeFixOf(notice('machines.notTaken', {}))).toBeNull()
  })

  it('signs the project’s account in on the machine that has none, not on the hub’s accounts page (BTN-1311)', () => {
    const absent = notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: 'machine-elsewhere', name: 'Example desktop', agent: 'codex' })
    expect(noticeFixOf(absent)).toEqual({ to: 'signIn', agent: 'codex', account: 'john.doe@example.com', on: 'machine-elsewhere' })
    expect(noticeFixOf(notice('machines.accountAbsent', { account: 'john.doe@example.com', machine: '', name: '' }))).toBeNull()
  })

  it('leaves to "Add account" a sign-in a machine of an older version names no agent or folder for (BTN-2560)', () => {
    const where = { account: 'john.doe@example.com', machine: 'machine-elsewhere', name: 'Example desktop' }
    const addOn = { to: 'signIn', on: 'machine-elsewhere' }
    expect(noticeFixOf(notice('machines.accountAbsent', where))).toEqual(addOn)
    expect(noticeFixOf(notice('machines.accountSignedOut', where))).toEqual(addOn)
    expect(noticeFixOf(notice('machines.accountSignedOut', { ...where, agent: 'claude' }))).toEqual(addOn)
  })

  it("opens the sign-in of the folder a notice names: a refused key, a sign-in run out or about to (BTN-2599)", () => {
    const signIn = { to: 'signIn', agent: 'codex', folder: 'work', account: 'john.doe@example.com' }
    const where = { account: 'john.doe@example.com', agent: 'codex', folder: 'work' }
    expect(noticeFixOf(notice('account.keyRejected', where))).toEqual(signIn)
    expect(noticeFixOf(notice('account.needsLogin', where))).toEqual(signIn)
    const { account, ...folder } = where
    expect(noticeFixOf(notice('eventLog.signInEnds', { key: 'Work', at: '2026-12-10T00:00:00Z', ...folder }))).toEqual({ to: 'signIn', ...folder })
    expect(noticeFixOf(notice('eventLog.signInEnds', { key: 'Work', at: '2026-12-10T00:00:00Z', ...folder, on: 'm1', machine: 'Build box' }))).toEqual({ to: 'signIn', ...folder, account: 'Work', on: 'm1' })
    // A limit that cannot be read for a sign-in's sake leads to it too.
    const revoked = notice('usage.chatGptRevoked', {})
    expect(noticeFixOf(notice('eventLog.usageOff', { account, ...folder }, { cause: revoked }))).toEqual(signIn)
    expect(noticeFixOf(notice('eventLog.usageUnread', { account, ...folder }))).toBeNull()
    expect(noticeFixOf(notice('account.keyRejected', { account: 'john.doe@example.com' }))).toEqual({ to: 'accounts' })
    expect(noticeFixOf(notice('copilot.notSignedIn', {}))).toEqual({ to: 'signIn', agent: 'copilot' })
  })

  it('opens the sign-in of the hub’s own signed-out account, and the accounts page when its folder is not told (BTN-2560)', () => {
    const signIn = { to: 'signIn', agent: 'claude', account: 'john.doe@example.com', folder: 'john' }
    for (const code of ['account.signedOut', 'account.loginExpired'] as const) {
      expect(noticeFixOf(notice(code, { account: 'john.doe@example.com', agent: 'claude', folder: 'john' }))).toEqual(signIn)
      expect(noticeFixOf(notice(code, { account: 'john.doe@example.com' }))).toEqual({ to: 'accounts' })
    }
  })

  it('leads a pair of two agents on a machine to the machines of the project (BTN-2106)', () => {
    const pair = notice('machines.profileAgent', { task: 'ABC-1', agent: 'Codex', account: 'Work', accountAgent: 'Claude', machine: 'machine-elsewhere', name: 'Example desktop' })
    expect(noticeFixOf(pair)).toEqual({ to: 'project', tab: 'machines' })
  })

  it('offers an account signed in only on a machine as the Account of a project its pool serves (EKR-156)', () => {
    const only = notice('machines.accountNotOnHub', { name: 'Example desktop', account: 'john.doe@example.com', project: 'project-1' })
    expect(noticeFixOf(only)).toEqual({ to: 'project', project: 'project-1', tab: 'sessions' })
    expect(noticeFixOf(notice('machines.accountNotOnHub', { name: 'Example desktop', account: 'john.doe@example.com' }))).toBeNull()
  })

  it('signs an account signed out on a machine elsewhere in again there (BTN-2013)', () => {
    const out = notice('machines.accountSignedOut', { account: 'john.doe@example.com', machine: 'machine-elsewhere', name: 'Example desktop', agent: 'claude', folder: 'john' })
    expect(noticeFixOf(out)).toEqual({ to: 'signIn', agent: 'claude', account: 'john.doe@example.com', folder: 'john', on: 'machine-elsewhere' })
  })

  it('sends a model the account does not have to the sessions tab of the project', () => {
    expect(noticeFixOf(notice('chain.modelUnavailable', { model: 'openai/denied' }))).toEqual({ to: 'project', tab: 'sessions' })
    expect(noticeFixOf(notice('chain.opencodeCopilot', {}))).toEqual({ to: 'project', tab: 'sessions' })
    expect(noticeFixOf(notice('copilot.modelUnavailable', { model: 'missing-model' }))).toEqual({ to: 'project', tab: 'sessions' })
  })

  it("sends a launch choice that starts nothing to where the task's launch is chosen (BTN-2113)", () => {
    const launch = { to: 'launch', task: 'ABC-1' }
    expect(noticeFixOf(notice('chain.unknownModel', { task: 'ABC-1', model: 'deepseek-v4.1', agent: 'OpenCode', account: 'opencode', known: ['opencode/big-pickle'] }))).toEqual(launch)
    expect(noticeFixOf(notice('chain.profileAgent', { task: 'ABC-1', agent: 'Codex', account: 'work', accountAgent: 'Claude Code' }))).toEqual(launch)
    expect(noticeFixOf(notice('chain.noAccount', { task: 'ABC-1', agent: 'Codex', account: '' }))).toEqual(launch)
  })

  it('sends an account the shared settings pick to their launch tab', () => {
    expect(noticeFixOf(notice('account.sharedPool', { agent: 'codex' }))).toEqual({ to: 'shared', tab: 'launch' })
  })

  it('sends a spent limit to the project pool and a lost sign-in to the accounts', () => {
    expect(noticeFixOf(notice('chain.limitSpent', { until: '12:00' }))).toEqual({ to: 'project', tab: 'sessions' })
    expect(noticeFixOf(notice('changelog.limitSpent', { account: 'acc', window: 'fiveHour' }))).toEqual({ to: 'project', tab: 'sessions' })
    expect(noticeFixOf(notice('account.signedOut', {}))).toEqual({ to: 'accounts' })
  })

  it('sends a refused key of a folder not told to the accounts, and one the page does not hold to nowhere', () => {
    expect(noticeFixOf(notice('account.keyRejected', { account: 'bad-key' }))).toEqual({ to: 'accounts' })
    expect(noticeFixOf(notice('account.keyRejectedOutside', { account: 'bad-key' }))).toBeNull()
  })

  it('sends a refused or missing token to Trackers and CI', () => {
    expect(noticeFixOf(notice('ci.noToken', { kind: 'forgejo' }))).toEqual({ to: 'shared', tab: 'trackers' })
    expect(noticeFixOf(notice('review.denied', { ci: 'Forgejo', status: 403 }))).toEqual({ to: 'shared', tab: 'trackers' })
    expect(noticeFixOf(notice('task.relabelFailed', { task: 'ABC-1' }))).toEqual({ to: 'shared', tab: 'trackers' })
  })

  it('sends the page token to Sign-in and devices, where the owner key is (BTN-1660)', () => {
    expect(noticeFixOf(notice('config.token', { host: '0.0.0.0' }))).toEqual({ to: 'shared', tab: 'signIn' })
    expect(noticeFixOf(notice('config.tokenShape', {}))).toEqual({ to: 'shared', tab: 'signIn' })
  })

  it('sends a file over the attachment limit to Interface, where the limit is', () => {
    expect(noticeFixOf(notice('builtin.fileTooLarge', { name: 'big.zip', limit: 25 * 1024 * 1024 }))).toEqual({ to: 'shared', tab: 'page' })
  })

  it('sends a failed automatic copy of the database to Backups (BTN-1083)', () => {
    expect(noticeFixOf(notice('storage.backupFailed', {}))).toEqual({ to: 'shared', tab: 'backup' })
    expect(noticeFixOf(notice('storage.backupCheckFailed', {}))).toEqual({ to: 'shared', tab: 'backup' })
  })

  it('finds the fix of a reason in the items or the cause', () => {
    const empty = notice('chain.empty', { project: 'ABC' }, { items: [notice('chain.emptyNone', {}), notice('chain.emptyLabels', { labels: ['ready'] })] })
    expect(noticeFixOf(empty)).toEqual({ to: 'project', tab: 'tracker' })
    expect(noticeFixOf(notice('claude.startFailed', { task: 'ABC-1', cwd: 'D:/abc' }, { cause: notice('prompt.empty', { before: 'x', value: 'null' }) }))).toEqual({ to: 'project', tab: 'sessions' })
  })

  it('offers a retry for both Claude trust failures, including nested notices', () => {
    const untrusted = notice('claude.untrusted', { task: 'GLS-4', folder: 'D:/gls', platform: 'win32', user: 'svc' })
    expect(noticeFixOf(untrusted)).toEqual({ to: 'resume' })
    expect(noticeFixOf(notice('chain.empty', { project: 'GLS' }, { cause: untrusted }))).toEqual({ to: 'resume' })
    expect(noticeFixOf(notice('claude.trustWriteFailed', { folder: 'D:/gls' }))).toEqual({ to: 'resume' })
  })

  it('offers Resume for a refused landing, unless its cause has a place of its own (BTN-1996)', () => {
    const refused = (cause: Parameters<typeof notice>[0], params: object) => notice('landing.refused', { task: 'ABC-1', main: 'main' }, { cause: notice(cause, params as never) })
    expect(noticeFixOf(refused('landing.foreign', { main: 'main' }))).toEqual({ to: 'resume' })
    expect(noticeFixOf(refused('landing.notReset', { main: 'main', commit: 'abc1234' }))).toEqual({ to: 'resume' })
    expect(noticeFixOf(refused('sync.push', { remote: 'origin', main: 'main' }))).toEqual({ to: 'resume' })
    expect(noticeFixOf(refused('git.readOnly', { profile: 'forge', url: 'https://example.com/abc.git' }))).toEqual({ to: 'shared', tab: 'trackers' })
  })

  it('has no fix for a notice nothing on the page fixes', () => {
    expect(noticeFixOf(notice('chain.emptyNone', {}))).toBeNull()
    expect(noticeFixOf(null)).toBeNull()
  })
})

describe('fieldFixOf', () => {
  it('opens the tab of a project field', () => {
    expect(fieldFixOf({ project: 'ABC', field: 'branch' })).toEqual({ to: 'project', project: 'ABC', tab: 'repo' })
    expect(fieldFixOf({ project: 'ABC', field: 'chain.terminal' })).toEqual({ to: 'project', project: 'ABC', tab: 'tracker' })
    expect(fieldFixOf({ project: 'ABC', field: 'accounts.claude' })).toEqual({ to: 'project', project: 'ABC', tab: 'sessions' })
    expect(fieldFixOf({ project: 'ABC', field: 'check' })).toEqual({ to: 'project', project: 'ABC', tab: 'ci' })
  })

  it('opens the tab of a shared field', () => {
    expect(fieldFixOf({ project: null, field: 'parallel' })).toEqual({ to: 'shared', tab: 'chain' })
    expect(fieldFixOf({ project: null, field: 'execution.claude' })).toEqual({ to: 'shared', tab: 'models' })
    expect(fieldFixOf({ project: null, field: 'context' })).toEqual({ to: 'shared', tab: 'sessions' })
    expect(fieldFixOf({ project: null, field: 'language' })).toEqual({ to: 'shared', tab: 'page' })
    expect(fieldFixOf({ project: null, field: 'allowedHosts' })).toEqual({ to: 'shared', tab: 'signIn' })
    expect(fieldFixOf({ project: null, field: 'machinesAddress' })).toEqual({ to: 'shared', tab: 'machines' })
    expect(fieldFixOf({ project: null, field: 'stats' })).toEqual({ to: 'shared', tab: 'stats' })
    expect(fieldFixOf({ project: null, field: 'backupDir' })).toEqual({ to: 'shared', tab: 'backup' })
  })
})
