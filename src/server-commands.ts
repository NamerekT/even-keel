import { cloudConnectionOf } from './account/cloud.js'
import type { BadgeSettings } from './badge/model.js'
import { CONSENT_ANSWERS, type ConsentAnswer } from './browser/consents.js'
import { statusMovesOf } from './chain/moves.js'
import { CLAUDE } from './claude/name.js'
import { DEFAULT_BRANCH, RULE_KEYS } from './config.js'
import { isLanguage } from './language.js'
import { leakItemsOf } from './leaks/apply.js'
import { fail } from './notice/notice.js'
import { isNotifyEventKind, type NotifyEventKind } from './notify/model.js'
import { notifySettingsOf } from './notify/settings.js'
import type { PushSubscriptionJson } from './notify/webpush/devices.js'
import type { ServerDeps } from './server-control.js'
import { accountOf, answerOf, appOf, baseOf, browserOf, choiceOf, cloneOf, codeOf, draftOf, editChoiceOf, feedDraftOf, flagOf, foldersOf, hotkeysOf, joinRequestsOf, labelList, leakNormValuesOf, memoryFoldersOf, listOf, mapOf, nameOf, noticeKindOf, numberOf, optionalProjectOf, optionalText, profileRulesOf, projectFormOf, givenValuesOf, projectOf, rulePatchOf, ruleRefOf, secretValuesOf, serverOf, sharedFormOf, switchOf, tallyDraftOf, tallyModeOf, taskOf, textOf } from './server-request.js'
import { cleanMachineSettings } from './service/machine-settings.js'
import { formOf } from './storage/move.js'
import { restartConfirmation } from './sessions/silence.js'

type Command = (deps: ServerDeps, body: Record<string, unknown>) => void | Promise<void>

function eventsOf(raw: unknown): NotifyEventKind[] {
  if (!Array.isArray(raw) || !raw.every(isNotifyEventKind)) throw fail('request.required', { field: 'events' })
  return raw
}

/** Where a stop block goes (BTN-980): the task right below it or `null` for the end of `milestone`. */
function stopPlaceOf(body: Record<string, unknown>): { before: string | null; milestone: string | null } {
  return { before: optionalText(body.before, 'before'), milestone: optionalText(body.milestone, 'milestone') }
}

/** The stop blocks a drop of a task moved along; none — the order alone. */
function stopMovesOf(body: Record<string, unknown>): [] | [(ReturnType<typeof stopPlaceOf> & { id: string })[]] {
  if (body.stops === undefined) return []
  if (!Array.isArray(body.stops)) throw fail('request.required', { field: 'stops' })
  return [body.stops.map((stop: Record<string, unknown> | null) => ({ id: textOf(stop?.id, 'id'), ...stopPlaceOf(stop ?? {}) }))]
}

function untilOf(body: Record<string, unknown>): { until?: string } {
  const until = optionalText(body.until, 'until')
  return until === null ? {} : { until }
}

function consentOf(raw: unknown): ConsentAnswer {
  const answer = CONSENT_ANSWERS.find((each) => each === raw)
  if (answer === undefined) throw fail('request.required', { field: 'answer' })
  return answer
}

function takeOf(raw: unknown): 'kept' | 'other' {
  if (raw !== 'kept' && raw !== 'other') throw fail('request.required', { field: 'take' })
  return raw
}

/**
 * How a command catches the hub's mirror of its machine up before it runs (BTN-2068). `whole` by default: the machine
 * reads its facts anew, since a command refuses by what the mirror says of a session. `none` — the command writes only
 * the hub's own settings and reads nothing of the machine, or catches up whole itself (a reply, `createChat`), or is the
 * stop of a command (BTN-2146): the machine itself looks whether the command runs, and the person waits for the stop.
 */
export function catchUpOf(command: string): 'whole' | 'none' {
  return HUB_ONLY.has(command) || command === 'session/command/stop' || (command.startsWith('notify/') && command !== 'notify/act') ? 'none' : 'whole'
}

const HUB_ONLY: ReadonlySet<string> = new Set([
  'chain/unattended',
  'chain/trim',
  'chain/stop/add',
  'chain/stop/move',
  'chain/stop/time',
  'chain/stop/remove',
  'project/moves',
  'project/milestone-order',
  'project/badge',
  'reports/settings',
  'updates/dismiss',
  'updates/mute',
  'updates/seen',
  'view/tests',
  'notices/dismiss',
  'notices/mute',
  'rules/set',
  'hotkeys/save',
  'session/answer',
  'secret/give',
  'secret/decline',
  'secret/replace',
  'secret/remove',
  'secret/unbind',
  // The machine itself looks whether its session still waits, and the person waits for the answer to land.
  'consent/answer',
  'launch/remove',
])

/** The page's commands by their path after `/api/`: each answers `{ok}`, and the state carries what it did. */
export const COMMANDS: Record<string, Command> = {
  'chain/start': ({ control }, body) => control.start(projectOf(body)),
  'chain/resume': ({ control }, body) => control.resume(projectOf(body)),
  'chain/stop': ({ control }, body) => control.stop(projectOf(body)),
  'chain/stopAfter': ({ control }, body) => control.stopAfter(projectOf(body), flagOf(body)),
  'chain/dequeue': ({ control }, body) => control.dequeue(projectOf(body)),
  'chain/order': ({ control }, body) => control.reorder(projectOf(body), listOf(body, 'request.taskList'), ...stopMovesOf(body)),
  'chain/queue': ({ control }, body) => control.requeue(listOf(body, 'request.projectList'), foldersOf(body)),
  'chain/stop/add': ({ control }, body) => void control.addStop(projectOf(body), { ...stopPlaceOf(body), ...untilOf(body) }),
  'chain/stop/move': ({ control }, body) => control.moveStop(projectOf(body), textOf(body.id, 'id'), stopPlaceOf(body)),
  'chain/stop/time': ({ control }, body) => control.timeStop(projectOf(body), textOf(body.id, 'id'), optionalText(body.until, 'until')),
  'chain/stop/remove': ({ control }, body) => control.removeStop(projectOf(body), textOf(body.id, 'id')),
  'chain/skip': ({ control }, body) => control.skip(projectOf(body), taskOf(body)),
  'chain/unskip': ({ control }, body) => control.unskip(projectOf(body), taskOf(body)),
  'chain/restart': ({ control }, body) => control.restart(projectOf(body), taskOf(body), restartConfirmation(body.confirmed)),
  'chain/dismiss': ({ control }, body) => control.dismiss(projectOf(body), taskOf(body)),
  'chain/reassign': ({ control }, body) => control.reassign(projectOf(body), taskOf(body)),
  'chain/accept': ({ control }, body) => control.accept(projectOf(body), taskOf(body), textOf(body.sessionId, 'sessionId')),
  'chain/closeUnpushed': ({ control }, body) => control.closeUnpushed(projectOf(body), taskOf(body)),
  'chain/unattended': ({ control }, body) => control.setUnattended(flagOf(body)),
  'chain/trim': ({ control }, body) => control.setTrimTools(flagOf(body)),
  'chain/refresh': ({ tasks }, body) => tasks.refresh(projectOf(body)),
  'task/ready': ({ tasks }, body) => tasks.ready(taskOf(body)),
  'task/unready': ({ tasks }, body) => tasks.unready(taskOf(body)),
  'task/answer': ({ tasks }, body) => tasks.answer(taskOf(body), textOf(body.text, 'text')),
  'task/labels': ({ tasks }, body) => tasks.relabel(taskOf(body), { add: labelList(body.add, 'add'), remove: labelList(body.remove, 'remove') }),
  'task/run': ({ tasks }, body) => tasks.setRun(taskOf(body), body),
  'task/milestone': ({ tasks }, body) => tasks.moveMilestone(taskOf(body), body.milestone === null ? null : textOf(body.milestone, 'milestone')),
  'session/answer': ({ sessions }, body) => sessions.answer(answerOf(body)),
  'session/mail/dismiss': ({ sessions }, body) => sessions.dismissMail(textOf(body.sessionId, 'sessionId')),
  'session/command/stop': ({ sessions }, body) => sessions.stopCommand(textOf(body.sessionId, 'sessionId'), textOf(body.tool, 'tool'), textOf(body.title, 'title')),
  'session/signin': ({ sessions }, body) => sessions.signIn(textOf(body.sessionId, 'sessionId')),
  'session/signin/cancel': ({ sessions }, body) => sessions.cancelSignIn(textOf(body.sessionId, 'sessionId')),
  'project/settings': ({ settings }, body) => settings.save(projectOf(body), projectFormOf(body), projectFormOf(baseOf(body))),
  'project/add': ({ settings }, body) => settings.add(draftOf(body)),
  'project/branch/adopt': ({ settings }, body) => settings.adoptBranch(projectOf(body), typeof body.machine === 'string' ? body.machine : undefined),
  'project/branch/restore': ({ settings }, body) => settings.restoreBranch(projectOf(body), typeof body.machine === 'string' ? body.machine : undefined),
  'project/remove': ({ settings }, body) => settings.remove(projectOf(body)),
  // Git is only turned on (BTN-1063): a tab open since before that, or a hand call, may still ask to turn it off.
  'project/git': ({ settings }, body) => {
    if (!switchOf(body.on, 'on')) throw fail('project.gitStaysOn', {})
    return settings.turnGitOn(projectOf(body), {
      slot: body.slot === undefined ? 0 : numberOf(body.slot, 'slot'),
      commit: body.commit === true,
      ...(body.branch === undefined ? {} : { branch: textOf(body.branch, 'branch') }),
    })
  },
  'project/feed/add': ({ settings }, body) => settings.addFeed(projectOf(body), feedDraftOf(body)),
  'project/feed/remove': ({ settings }, body) => settings.removeFeed(projectOf(body), textOf(body.feed, 'feed')),
  'project/feed/profile': ({ settings }, body) =>
    settings.linkFeed(projectOf(body), textOf(body.feed, 'feed'), body.profile === null ? null : textOf(body.profile, 'profile')),
  'project/feed/rules': ({ settings }, body) => settings.feedRules(projectOf(body), textOf(body.feed, 'feed'), profileRulesOf(body.rules, RULE_KEYS)),
  'project/moves': ({ settings }, body) =>
    settings.sourceMoves(projectOf(body), body.feed === null || body.feed === undefined ? null : textOf(body.feed, 'feed'), statusMovesOf(body.moves, 'moves')),
  'project/milestone-order': ({ settings }, body) => settings.milestoneOrder(projectOf(body), listOf(body, 'request.milestoneList')),
  'project/badge': ({ settings }, body) => settings.badge(projectOf(body), body.badge === null ? null : (body.badge as BadgeSettings)),
  'leaks/norms': ({ settings }, body) => settings.leakNorms(projectOf(body), leakNormValuesOf(body.values)),
  'leaks/apply': ({ settings }, body) => settings.applyLeaks(projectOf(body), leakItemsOf(body.items)),
  'leaks/return': ({ settings }, body) => {
    const [item] = leakItemsOf([{ kind: body.kind, name: body.name, action: 'keep' }])
    return settings.returnLeak(projectOf(body), item!.kind, item!.name)
  },
  settings: ({ settings }, body) => settings.saveShared(sharedFormOf(body), sharedFormOf(baseOf(body))),
  'updates/dismiss': ({ settings }, body) => settings.dismissUpdate(textOf(body.version, 'version')),
  'updates/mute': ({ settings }) => settings.muteUpdates(),
  'view/tests': ({ settings }, body) => {
    if (body.page !== 'home' && body.page !== 'stats') throw fail('request.required', { field: 'page' })
    settings.showTests(body.page, switchOf(body.on, 'on'))
  },
  'notices/dismiss': ({ settings }, body) => settings.dismissNotices(mapOf<string>(body.entries, 'entries', (stamp) => typeof stamp === 'string')),
  'hotkeys/save': ({ settings }, body) => settings.saveHotkeys(browserOf(body), hotkeysOf(body)),
  'notices/mute': ({ settings }, body) =>
    settings.muteNotice(optionalProjectOf(body) ?? null, noticeKindOf(body.kind), body.shown === null ? null : switchOf(body.shown, 'shown')),
  'rules/set': ({ settings }, body) => {
    const project = optionalProjectOf(body) ?? null
    settings.setRuleFile(project, ruleRefOf(body, project), rulePatchOf(body.switches))
  },
  'notify/events': ({ notify }, body) => notify?.events(textOf(body.channel, 'channel'), eventsOf(body.events)),
  'notify/quiet': ({ notify }, body) => notify?.quiet(notifySettingsOf({ quiet: body.quiet }).quiet),
  'notify/preview': ({ notify }, body) => notify?.preview(notifySettingsOf({ preview: body.preview }).preview),
  'notify/resets': ({ notify }, body) => notify?.resets(notifySettingsOf({ resetDays: numberOf(body.days, 'days') }).resetDays),
  'notify/channel/rename': ({ notify }, body) => notify?.rename(textOf(body.channel, 'channel'), textOf(body.name, 'name')),
  'notify/channel/remove': ({ notify }, body) => notify?.remove(textOf(body.channel, 'channel')),
  'notify/channel/test': ({ notify }, body) => notify?.test(textOf(body.channel, 'channel')),
  'notify/act': ({ notify }, body) => notify?.act(textOf(body.id, 'id'), textOf(body.choice, 'choice'), textOf(body.via, 'via')),
  'reports/settings': ({ reports }, body) => reports?.save(projectOf(body), body.settings),
  'notify/project': ({ notify }, body) => notify?.project(projectOf(body), switchOf(body.on, 'on')),
  'notify/push/add': ({ notify }, body) =>
    notify?.pushAdd(body.subscription as PushSubscriptionJson, typeof body.agent === 'string' ? body.agent : undefined),
  'notify/push/remove': ({ notify }, body) => notify?.pushRemove(textOf(body.device, 'device')),
  'notify/push/dismissed': ({ notify }, body) => notify?.pushDismissed(textOf(body.tag, 'tag'), textOf(body.endpoint, 'endpoint')),
  'notify/telegram/start': ({ notify }, body) => notify?.telegramStart(textOf(body.token, 'token')),
  'notify/telegram/connect': ({ notify }) => notify?.telegramConnect(),
  'notify/telegram/cancel': ({ notify }) => notify?.telegramCancel(),
  'notify/oneway/add': ({ notify }, body) => {
    const field = (name: 'server' | 'topic' | 'token' | 'url') => (typeof body[name] === 'string' ? (body[name] as string) : undefined)
    return notify?.onewayAdd(textOf(body.kind, 'kind'), { server: field('server'), topic: field('topic'), token: field('token'), url: field('url') })
  },
  'updates/install': ({ settings }) => settings.installUpdate(),
  'updates/revert': ({ settings }) => settings.revertUpdate(),
  'updates/restart': ({ settings }) => settings.restartService(),
  'updates/seen': ({ settings }) => settings.closeUpdateResult(),
  'updates/warm': ({ settings }, body) => settings.warmAhead(numberOf(body.ms, 'ms')),
  'account/add': ({ account }, body) =>
    account.add(body.agent === undefined ? CLAUDE : textOf(body.agent, 'agent'), body.method === undefined ? undefined : textOf(body.method, 'method')),
  'account/discover': ({ account }, body) => account.discoverGlobal(textOf(body.agent, 'agent')),
  'account/discoverAll': ({ account }) => account.discoverGlobals(),
  'cli/download': ({ cli }, body) => cli?.download(textOf(body.agent, 'agent'), body.source === 'latest' ? 'latest' : 'checked'),
  'cli/system': ({ cli }, body) => cli?.system(textOf(body.agent, 'agent')),
  'cli/checked': ({ cli }, body) => cli?.checked(textOf(body.agent, 'agent')),
  'cli/check': ({ cli }) => cli?.check(),
  'huly/install': ({ hulyClient }) => hulyClient?.install(),
  'storage/backup': ({ backup }) => backup?.copyNow(),
  'config/settleConflict': ({ configConflicts }, body) =>
    configConflicts?.settleConfig(textOf(body.file, 'file'), textOf(body.hash, 'hash'), takeOf(body.take)),
  'machines/revoke': ({ machines }, body) => machines?.revoke(textOf(body.machine, 'machine')),
  'machines/decline': ({ machineRequests }, body) => machineRequests?.decline(textOf(body.request, 'request')),
  'machines/join': ({ pool }, body) => pool?.join(textOf(body.machine, 'machine'), joinRequestsOf(body)),
  'machines/connect': ({ pool }, body) =>
    pool?.connect(projectOf(body), {
      machine: textOf(body.machine, 'machine'),
      clone: cloneOf(body.clone),
      ...(typeof body.folder === 'string' && body.folder.trim() !== '' && { folder: body.folder.trim() }),
      ...(typeof body.copyFrom === 'string' && body.copyFrom !== '' && { copyFrom: body.copyFrom }),
      ...(body.send === true && { send: typeof body.address === 'string' && body.address.trim() !== '' ? { url: body.address.trim() } : {} }),
    }),
  'machines/enable': ({ pool }, body) => pool?.enable(projectOf(body), textOf(body.machine, 'machine'), switchOf(body.enabled, 'enabled')),
  'machines/remotes': ({ pool }, body) => pool?.addRemotes(projectOf(body), textOf(body.machine, 'machine'), textOf(body.folder, 'folder')),
  'machines/settings': ({ pool }, body) => pool?.settings(projectOf(body), textOf(body.machine, 'machine'), cleanMachineSettings(body.settings)),
  'machines/run': ({ pool }, body) => pool?.run(textOf(body.machine, 'machine'), optionalProjectOf(body) ?? null, { profile: body.profile, account: body.account }),
  'machines/capacity': ({ machinePage }, body) => machinePage?.capacity(textOf(body.machine, 'machine'), body.capacity as number),
  'machines/color': ({ machinePage }, body) => machinePage?.color(textOf(body.machine, 'machine'), body.color === null ? null : textOf(body.color, 'color')),
  'machines/update': ({ machinePage }, body) => machinePage?.update(textOf(body.machine, 'machine')),
  'machines/memory': ({ machinePage }, body) => machinePage?.memoryFolders(textOf(body.machine, 'machine'), memoryFoldersOf(body.folders)),
  'machines/ownConfig': ({ machinePage }, body) => machinePage?.ownConfig(textOf(body.machine, 'machine'), flagOf(body)),
  'machines/gitIdentity': ({ machinePage }, body) => machinePage?.gitIdentity(textOf(body.machine, 'machine'), textOf(body.name, 'name'), textOf(body.email, 'email')),
  'machines/mainFolder': ({ machinePage }, body) => machinePage?.mainFolder(textOf(body.machine, 'machine'), textOf(body.folder, 'folder')),
  'machines/removeFolder': ({ machinePage }, body) => machinePage?.removeFolder(textOf(body.machine, 'machine'), textOf(body.folder, 'folder')),
  'machines/takeOver': ({ machines }, body) => machines?.takeOver(typeof body.machine === 'string' ? body.machine : undefined, textOf(body.project, 'project'), textOf(body.owner, 'owner')),
  'machines/login': ({ machines }, body) => machines?.login(
    textOf(body.machine, 'machine'),
    body.agent === undefined ? CLAUDE : textOf(body.agent, 'agent'),
    body.account === undefined ? undefined : textOf(body.account, 'account'),
    body.method === undefined ? undefined : textOf(body.method, 'method'),
  ),
  'machines/useGlobal': ({ machines }, body) => machines?.useGlobal(textOf(body.machine, 'machine'), textOf(body.agent, 'agent')),
  'machines/code': ({ machines }, body) => machines?.code(textOf(body.machine, 'machine'), codeOf(body)),
  'machines/token': ({ machines }, body) =>
    machines?.token(textOf(body.machine, 'machine'), textOf(body.token, 'token'), {
      ...(typeof body.account === 'string' && body.account !== '' && { account: body.account }),
      ...(typeof body.folder === 'string' && body.folder !== '' && { folder: body.folder }),
      ...(typeof body.name === 'string' && { name: body.name }),
    }),
  'machines/setupToken': ({ machines }, body) =>
    machines?.setupToken(textOf(body.machine, 'machine'), {
      ...(typeof body.account === 'string' && body.account !== '' && { account: body.account }),
      ...(typeof body.folder === 'string' && body.folder !== '' && { folder: body.folder }),
      ...(typeof body.name === 'string' && { name: body.name }),
      ...(body.replace === true && { replace: true }),
    }),
  'machines/sharedToken': ({ machines }, body) =>
    machines?.sharedToken(textOf(body.machine, 'machine'), textOf(body.from, 'from'), ...(typeof body.folder === 'string' && body.folder !== '' ? [body.folder] : [])),
  'machines/tokenKeep': ({ machines }, body) => machines?.tokenKeep(textOf(body.machine, 'machine')),
  'machines/cancel': ({ machines }, body) => machines?.cancel(textOf(body.machine, 'machine')),
  'machines/installCli': ({ machines }, body) => machines?.installCli(textOf(body.machine, 'machine'), textOf(body.agent, 'agent')),
  'machines/moveOpenCode': ({ machines }, body) => machines?.moveOpenCode(textOf(body.machine, 'machine')),
  'machines/checkClis': ({ machines }, body) => machines?.checkClis(textOf(body.machine, 'machine')),
  'machines/copyAgain': ({ machines }, body) => machines?.copyAgain(textOf(body.machine, 'machine'), textOf(body.agent, 'agent')),
  'machines/account/remove': ({ machineAccounts }, body) => machineAccounts?.remove(textOf(body.machine, 'machine'), accountOf(body)),
  'machines/account/keep': ({ machineAccounts }, body) => machineAccounts?.keep(textOf(body.machine, 'machine'), accountOf(body)),
  'machines/account/app': ({ machineAccounts }, body) => machineAccounts?.app(textOf(body.machine, 'machine'), appOf(body), accountOf(body)),
  'machines/account/name': ({ machineAccounts }, body) =>
    machineAccounts?.rename(textOf(body.machine, 'machine'), accountOf(body), typeof body.name === 'string' ? body.name : ''),
  'machines/account/switch': ({ machineAccounts }, body) => machineAccounts?.switchTo(textOf(body.machine, 'machine'), accountOf(body)),
  'machines/account/key': ({ machineAccounts }, body) => machineAccounts?.replaceKey(textOf(body.machine, 'machine'), accountOf(body), textOf(body.key, 'key')),
  'machines/account/link': ({ machineAccounts }, body) => machineAccounts?.link(textOf(body.machine, 'machine'), accountOf(body), textOf(body.hub, 'hub')),
  'machines/account/unlink': ({ machineAccounts }, body) => machineAccounts?.unlink(textOf(body.machine, 'machine'), accountOf(body)),
  'machines/key': ({ machineAccounts }, body) => machineAccounts?.key(textOf(body.machine, 'machine'), {
    agent: body.agent === undefined ? CLAUDE : textOf(body.agent, 'agent'),
    key: textOf(body.key, 'key'),
    name: typeof body.name === 'string' ? body.name : '',
    ...(typeof body.folder === 'string' && body.folder !== '' && { folder: body.folder }),
    ...(typeof body.provider === 'string' && body.provider !== '' && { provider: body.provider }),
  }),
  'machines/sharedKey': ({ machineAccounts }, body) => machineAccounts?.sharedKey(textOf(body.machine, 'machine'), {
    agent: textOf(body.agent, 'agent'),
    from: {
      account: textOf(body.from, 'from'),
      ...(typeof body.fromMachine === 'string' && body.fromMachine !== '' && { machine: body.fromMachine }),
    },
    name: typeof body.name === 'string' ? body.name : '',
    ...(typeof body.folder === 'string' && body.folder !== '' && { folder: body.folder }),
    ...(typeof body.provider === 'string' && body.provider !== '' && { provider: body.provider }),
  }),
  // The page sends its language: on the first run none is chosen yet, and the demo speaks the one the person reads.
  'demo/start': async ({ demo }, body) => void (await demo?.start(isLanguage(body.language) ? body.language : undefined)),
  'demo/again': async ({ demo }, body) => void (await demo?.again(isLanguage(body.language) ? body.language : undefined)),
  'demo/remove': async ({ demo }) => demo?.remove(),
  'git/check': ({ git }) => git?.check(),
  'git/identity': ({ git }, body) => git?.identity(textOf(body.name, 'name'), textOf(body.email, 'email')),
  'git/init': ({ git }, body) => git?.init(textOf(body.repo, 'repo').trim(), textOf(body.branch, 'branch').trim() || DEFAULT_BRANCH),
  'job/retry': ({ jobs }, body) => jobs?.retry(textOf(body.id, 'id')),
  'job/cancel': ({ jobs }, body) => jobs?.cancel(textOf(body.id, 'id')),
  'job/close': ({ jobs }, body) => jobs?.close(textOf(body.id, 'id')),
  'account/global': ({ account }, body) => account.useGlobal(textOf(body.agent, 'agent')),
  'account/api': ({ account }, body) =>
    account.addApiKey(
      typeof body.name === 'string' ? body.name : '',
      textOf(body.key, 'key'),
      body.agent === undefined ? CLAUDE : textOf(body.agent, 'agent'),
      ...(body.provider === undefined ? [] : [textOf(body.provider, 'provider')]),
    ),
  'account/cloud': ({ account }, body) => account.addCloud(typeof body.name === 'string' ? body.name : '', cloudConnectionOf(body)),
  'account/token': async ({ account, sessions }, body) => {
    const sameAs = typeof body.sameAs === 'string' && body.sameAs !== '' ? body.sameAs : undefined
    await account.addLongToken(typeof body.name === 'string' ? body.name : '', textOf(body.token, 'token'), ...(sameAs === undefined ? [] : [sameAs]))
    // The account's folder may have been on a token already: the new one shows in nothing the cards read.
    if (sameAs !== undefined) sessions.secretReplaced(sameAs)
  },
  'account/tokenKeep': ({ account }) => account.keepRefusedToken(),
  'account/setupToken': ({ account }, body) => {
    const given = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)
    const replaced = body.replace === true ? textOf(body.folder, 'folder') : undefined
    const sameAs = given(body.sameAs)
    const name = typeof body.name === 'string' ? body.name : ''
    return account.issueToken({
      name,
      ...(sameAs !== undefined && { sameAs }),
      ...(replaced !== undefined && { replace: replaced }),
      asked: { name, ...(sameAs !== undefined && { sameAs }), ...(replaced !== undefined && { folder: replaced, replace: true as const }) },
    })
  },
  'account/aws': ({ account }) => account.readAws(),
  'account/gcloud': ({ account }) => account.readGcloud(),
  'account/azure': ({ account }) => account.readAzure(),
  'account/key': async ({ account, sessions }, body) => {
    const key = accountOf(body)
    await account.replaceApiKey(key, textOf(body.key, 'key'))
    sessions.secretReplaced(key)
  },
  'account/management-key': ({ account }, body) => account.setManagementKey(accountOf(body), body.key === null ? null : textOf(body.key, 'key')),
  'account/renew': ({ account }, body) => account.renew(accountOf(body), ...(body.method === undefined ? [] : [textOf(body.method, 'method')])),
  'account/switch': ({ account }, body) => account.switchTo(accountOf(body)),
  'account/app': ({ account }, body) => account.switchApp(appOf(body), accountOf(body)),
  'account/remove': ({ account }, body) => account.remove(accountOf(body)),
  'account/keep': ({ account }, body) => account.keep(accountOf(body)),
  'account/name': ({ account }, body) => account.rename(accountOf(body), typeof body.name === 'string' ? body.name : ''),
  'account/settings-edit': ({ account }, body) => account.resolveSettingsEdit(accountOf(body), body.keys === undefined ? textOf(body.key, 'key') : labelList(body.keys, 'keys'), editChoiceOf(body.choice)),
  'account/own-setting': ({ account }, body) => account.dropOwnSetting(accountOf(body), textOf(body.key, 'key')),
  'account/remote': ({ account }, body) => account.enableRemote(accountOf(body)),
  'account/code': ({ account }, body) => account.code(codeOf(body)),
  'account/cancel': ({ account }) => account.cancel(),
  'account/installCli': ({ account }, body) => account.installCli(textOf(body.agent, 'agent')),
  'account/moveOpenCode': ({ account }) => account.moveOpenCode(),
  'packages/install': ({ packages }, body) => packages.install(nameOf(body)),
  'packages/update': ({ packages }, body) => packages.update(nameOf(body)),
  'packages/check': ({ packages }) => packages.checkAll(),
  'packages/remove': ({ packages }, body) => packages.remove(nameOf(body)),
  'packages/marketplace': ({ packages }) => packages.addMarketplace(),
  'packages/plugin': ({ packages }, body) => packages.addPlugin(textOf(body.plugin, 'plugin'), textOf(body.marketplace, 'marketplace'), optionalProjectOf(body)),
  'packages/server': ({ packages }, body) => packages.addServer(nameOf(body), serverOf(body.server), optionalProjectOf(body)),
  'packages/import': ({ packages }, body) => packages.importRepo(projectOf(body)),
  'packages/project': ({ packages }, body) => packages.choose(projectOf(body), nameOf(body), choiceOf(body.choice)),
  'packages/default': ({ packages }, body) => packages.setDefault(nameOf(body), flagOf(body)),
  'packages/scripts': ({ packages }, body) => packages.setScripts(nameOf(body), flagOf(body)),
  'packages/setting': ({ packages }, body) =>
    packages.setSetting(nameOf(body), textOf(body.key, 'key'), body.value === null ? null : textOf(body.value, 'value'), optionalProjectOf(body)),
  'packages/key': ({ packages }, body) => packages.setKey(nameOf(body), textOf(body.value, 'value')),
  'secrets/set': ({ secrets }, body) => secrets.set(nameOf(body), textOf(body.value, 'value')),
  'secrets/remove': ({ secrets }, body) => secrets.remove(nameOf(body)),
  'secrets/update': ({ secrets }, body) => secrets.update(secretValuesOf(body.values)),
  'secret/give': ({ askedSecrets }, body) => askedSecrets.give(textOf(body.id, 'id'), givenValuesOf(body.values), body.forProject === true),
  'secret/decline': ({ askedSecrets }, body) => askedSecrets.decline(textOf(body.id, 'id')),
  'secret/replace': ({ askedSecrets }, body) => askedSecrets.replace(projectOf(body), nameOf(body), textOf(body.value, 'value')),
  'secret/remove': ({ askedSecrets }, body) => askedSecrets.remove(projectOf(body), nameOf(body)),
  'secret/unbind': ({ askedSecrets }, body) => askedSecrets.unbind(projectOf(body), nameOf(body), textOf(body.origin, 'origin')),
  'siteOffer/see': ({ siteOffers }, body) => siteOffers?.see(projectOf(body), textOf(body.place, 'place')),
  'siteOffer/close': ({ siteOffers }, body) => siteOffers?.close(projectOf(body)),
  'consent/ownSite': ({ consents }, body) => consents.own(textOf(body.id, 'id')),
  'consent/askAgain': ({ consents }, body) => consents.askAgain(projectOf(body), textOf(body.site, 'site')),
  'consent/answer': ({ consents }, body) => consents.answer(textOf(body.id, 'id'), consentOf(body.answer)),
  'stats/tally': ({ tally }, body) => tally.set(tallyModeOf(body.mode), tallyDraftOf(body.server)),
  'storage/server': ({ stateDb }, body) => stateDb?.server(formOf(body.server)),
  'storage/local': ({ stateDb }) => stateDb?.local(),
  'launch/remove': ({ launchProfiles }, body) => launchProfiles.remove(textOf(body.id, 'id'), body.by == null ? null : textOf(body.by, 'by')),
  'profiles/remove': ({ profiles }, body) => profiles.remove(textOf(body.id, 'id')),
  'profiles/default': ({ profiles }, body) => profiles.setDefault(textOf(body.id, 'id')),
  'profiles/disable': ({ profiles }, body) => profiles.setDisabled(textOf(body.id, 'id'), body.disabled === true),
  'profiles/handSessions': ({ profiles }, body) => profiles.setHandSessions(textOf(body.id, 'id'), body.on === true),
  'profiles/rules': ({ profiles }, body) => profiles.setRules(textOf(body.id, 'id'), profileRulesOf(body.rules)),
  'profiles/moves': ({ settings }, body) => settings.profileMoves(textOf(body.id, 'id'), statusMovesOf(body.moves, 'moves')),
  'profiles/link': ({ profiles }, body) => profiles.link(projectOf(body), body.profile === null ? null : textOf(body.profile, 'profile')),
}
