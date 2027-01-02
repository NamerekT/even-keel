import type { RelayCause } from '../chain/model.js'
import type { SpentWindow } from '../changelog/limit.js'
import type { CiKind } from '../ci/model.js'
import type { UpdateBlock } from '../updates/model.js'
import { STARTUP_NOTICES } from './en-startup.js'
import { AGENT_NAMES, BUILTIN_FIELDS, consentAct, FORGES, GIT_STEPS, MODELS_NAMED, MOVE_LABELS, PROVIDER_NAMES, SPENT_WINDOWS, UPDATE_BLOCKS, list, megabytes, npmTrouble, sizeShown, whose, type BuiltinField, type ClaudeRecovery, type ConsentAct, type ConsentTold, type GitStep, type MoveLevel, type MoveWhen, type ShownPath } from './en-values.js'

export { AGENT_NAMES, FORGES, MODELS_NAMED, PROVIDER_NAMES, megabytes, npmTrouble, sizeShown, whose, type BuiltinField, type ConsentAct, type GitStep, type MoveLevel } from './en-values.js'

// The English texts of the server's messages: the log and the English page both read them.
import { REVIEW_NOTICES } from './en-review.js'
import { TRANSFER_NOTICES } from './en-transfer.js'
import { NOTIFY_NOTICES } from './en-notify.js'

export const en = {
  ...REVIEW_NOTICES,
  ...TRANSFER_NOTICES,
  ...NOTIFY_NOTICES,
  'account.overageRisk': () => 'Paid usage may start before Even Keel detects it.',
  'account.overagePolicy': () => 'Even Keel stops on paid usage or, for Claude, a spent included allowance, and waits for its reset. Detection may lag five minutes: set a hard spending cap with the provider.',
  'account.overageAdvice': (p: { provider: 'claude' | 'chatgpt' | 'github' }) => p.provider === 'chatgpt'
    ? 'For this chain account, turn off automatic credit reload or set its monthly spending cap in ChatGPT where supported.'
    : p.provider === 'claude' ? 'For this chain account, turn off Extra usage or set its monthly spending limit in Claude.'
    : 'For this chain account, turn off additional paid usage or set its monthly budget in GitHub.',
  'account.overageSettings': () => 'Provider spending settings',
  'tracker.closePending': () => 'tracker refused closure',
  // `held` — no retry of Even Keel's own: the cause of a paused chain or a refused "Accept as answer" (BTN-1163).
  'tracker.completeRefused': (p: { task: string; status?: string; level?: MoveLevel; held?: true }) =>
    p.status === undefined
      ? `${p.task} ${p.held ? 'is done' : 'is merged'}, but the tracker refused to close it. Fill the required field or close the task in the tracker yourself${p.held ? '' : '; Even Keel retries by itself'}. Tracker response`
      : `${p.task} ${p.held ? 'is done' : 'is merged'}, but the tracker refused to move it to "${p.status}". Fill the required field, pick another status in ${MOVE_LABELS.done} or close the task yourself${p.held ? '' : '; Even Keel retries by itself'}. Tracker response`,
  'statusMove.refused': (p: { task: string; status: string; setting: MoveWhen; level: MoveLevel }) =>
    `The tracker did not move ${p.task} to "${p.status}" (${MOVE_LABELS[p.setting]}). The chain goes on; pick another status in ${MOVE_LABELS[p.setting]} or move the task yourself. Tracker response`,
  'statusMove.outside': (p: { task: string; status: string; setting: MoveWhen; level: MoveLevel }) =>
    `${p.task} stayed where it was: "${p.status}" of ${MOVE_LABELS[p.setting]} is out of the chain by its rules, and the chain would let the task go at once. Pick a status in the chain.`,
  'statusMove.notDone': (p: { task: string; status: string; level: MoveLevel; held?: true }) =>
    `${p.task} ${p.held ? 'is done' : 'is merged'}, but stays open: the chain rules do not take "${p.status}" of ${MOVE_LABELS.done} for done. Pick a done status there${p.held ? ' or close the task yourself.' : '. Even Keel retries automatically.'}`,
  'statusMoves.outside': (p: { status: string; setting: MoveWhen }) =>
    `"${p.status}" of ${MOVE_LABELS[p.setting]} is out of the chain by the chain rules: the chain would let a task go as soon as it moved there. Pick a status in the chain.`,
  'statusMoves.notDone': (p: { status: string }) => `The chain rules do not take "${p.status}" of ${MOVE_LABELS.done} for done: the chain would never see a task there closed. Pick a done status.`,
  'statusMoves.unknown': (p: { status: string; setting: MoveWhen | 'done' }) =>
    `The tracker has no status "${p.status}" for ${MOVE_LABELS[p.setting]}: the move would fail when it comes. Pick a status from the list.`,
  'gitlab.url': () => 'Enter the GitLab server web address in Trackers and CI, without /api/v4.',
  'gitlab.token': () => 'Add a GitLab profile in Trackers and CI with a personal access token that has the api scope.',
  'forgejo.scope': (p: { scope: string }) =>
    p.scope.includes(',')
      ? `The Forgejo token lacks one of the scopes ${p.scope}. Make a token with one of them and the old one's scopes on Forgejo's Applications page and save it in the Forgejo profile in Trackers and CI.`
      : `The Forgejo token lacks the ${p.scope} scope. Make a token with it and the old one's scopes on Forgejo's Applications page and save it in the Forgejo profile in Trackers and CI.`,
  'jira.url': () => 'Enter the Jira site address in Trackers and CI as https://<site>.atlassian.net, without a path.',
  'jira.incomplete': () => 'Fill in the site address, the e-mail and the API token of the Jira profile in Trackers and CI.',
  'jira.mcpSite': () => 'The MCP token cannot see this Jira site. Enable API token authentication for the Atlassian MCP server in your organization’s admin settings, then create a new Atlassian MCP V2 token.',
  'jira.mcpToken': () => 'The Atlassian MCP server refused the MCP token. Enable API token authentication in your organization’s admin settings, then create a new Atlassian MCP V2 token for this e-mail.',
  'jira.blocksType': (p: { types: string }) =>
    `Jira has no issue link type named Blocks (it has: ${p.types || 'none'}), and Even Keel orders the chain by it. Give a link type that name back in Jira's settings, Issue linking.`,
  text: (p: { text: string }) => p.text,

  'chain.unknownProject': (p: { project: string }) => `chain: ${p.project} is not a configured project`,
  'chain.notOpen': (p: { task: string; project: string }) => `chain: ${p.task} is not an open task of ${p.project}`,
  'chain.launching': (p: { task: string }) => `chain: ${p.task} is still launching; try again in a moment`,
  'chain.midTurn': (p: { task: string }) => `chain: ${p.task} is mid-turn; wait until its session stops`,
  'chain.restartChanged': (p: { task: string }) => `${p.task}: the session or its last write changed. Check the session and confirm New session again.`,
  'chain.silentTurn': (p: { task: string; since: string; restartAt: string; hungAt: string }) =>
    `${p.task} has written nothing since ${p.since}. New session can interrupt the turn with confirmation from ${p.restartAt}; it becomes available without confirmation at ${p.hungAt} if silence continues.`,
  'chain.notCurrent': (p: { task: string }) => `chain: ${p.task} is not the current task of a chain`,
  'chain.limitsUnread': (p: { account: string; next?: string }) =>
    `Waiting for the first answer about the limits of the account ${p.account}: without it a spent limit looks free.${p.next === undefined ? '' : ` The next poll is at ${p.next}.`}`,
  'chain.limitSpent': (p: { until: string; account?: string; provider?: string }) =>
    `chain: The usage limit is spent until ${p.until}${p.account === undefined ? '' : ` on ${p.provider ?? ''} account “${p.account}”`}. Wait for the reset, or pick another account in Project settings → Sessions or in Launch on the task's card.`,
  'chain.limitHeld': (p: { until: string; account?: string; provider?: string }) =>
    `Not yet: the usage limit is spent until ${p.until}${p.account === undefined ? '' : ` on ${p.provider ?? ''} account “${p.account}”`}. The chain hands the task to a new session by itself once the limit frees up.`,
  'session.transient': () => 'waiting to retry',
  'session.approvalExpired': (p: { tool: string }) =>
    `The question about the ${p.tool} call is closed: the CLI stopped waiting for an answer and refused the call itself, it did not run. The session goes on without it.`,
  'session.transientRetry': (p: { at: string }) => `The model is temporarily unavailable. The dispatcher will retry this same session at ${p.at}. You can continue it now from the chat or start a new session.`,
  'session.cutOff': () => 'The turn broke off midway: its process ended, as a restart of Even Keel ends it. The session waits until it gets a message: press Continue or write in the chat.',
  'session.cutOffShort': () => 'turn broke off by a restart',
  'signIn.notOut': () => 'The session is no longer refused for its sign-in, so there is nothing to sign in to. Write to it in the chat.',
  'command.noSession': () => 'The session is no longer running, so there is no command to stop.',
  'command.unclear': () => 'The command was not stopped: its process cannot be told from another command of the session. Wait for it, or stop the session.',
  'command.failed': () => 'The command was not stopped. Try again, or stop the session.',
  'command.notSupported': () => 'Commands of this session cannot be stopped one by one. Stop the session instead.',
  'command.oldMachine': () => 'The session’s machine runs an older Even Keel that cannot stop a command. Update it in Machines, then try again.',
  'chain.noSession': (p: { task: string }) => `chain: no session of ${p.task} is known`,
  'chain.profileAgent': (p: { task: string; agent: string; account: string; accountAgent: string }) =>
    `chain: ${p.task} waits: its profile is for ${p.agent}, and the account ${p.account} is of ${p.accountAgent}`,
  /** `account` empty — the settings name none. */
  'chain.noAccount': (p: { task: string; agent: string; account: string }) =>
    `chain: ${p.task} waits: ${p.account === '' ? `no ${p.agent} account is chosen` : `there is no ${p.agent} account ${p.account}`}`,
  'profile.name': (p: { limit: number }) => `a launch profile needs a name of up to ${p.limit} characters`,
  'profile.nameTaken': (p: { name: string }) => `there is a launch profile ${p.name} already; give this one another name`,
  'profile.unknown': (p: { name: string; known: string[] }) => `there is no launch profile ${p.name}; ${p.known.length === 0 ? 'there are none' : `there are ${list(p.known)}`}`,
  'profile.window': (p: { value: string }) => `the auto-compaction window ${p.value} must be a positive whole number of tokens, or empty for the model's own`,
  'profile.windowOver': (p: { window: number; context: number; model: string }) => `the auto-compaction window ${p.window} is larger than the context of ${p.model}, ${p.context} tokens`,
  'profile.placeholder': (p: { placeholder: string }) => `the prompt has ${p.placeholder}, but a profile's prompt goes to the session as it is, without substitutions`,
  'profile.noModel': (p: { model: string; agent: string; known: string[] }) =>
    `no ${p.agent} account has the model ${p.model}; there are ${list(p.known.slice(0, MODELS_NAMED)) || 'none'}${p.known.length > MODELS_NAMED ? ` and ${p.known.length - MODELS_NAMED} more` : ''}`,
  'profile.modelUnlisted': (p: { model: string; agent: string; known: string[] }) =>
    `${p.model} is in no list of the ${p.agent} accounts, and their lists are not full: a wrong name is an error of the session's first turn${p.known.length === 0 ? '' : `; the nearest names are ${list(p.known.slice(0, MODELS_NAMED))}`}`,
  'profile.noEffort': (p: { effort: string; model: string; known: string[] }) => `${p.model} has no effort ${p.effort}; ${p.known.length === 0 ? 'it takes none' : `it takes ${list(p.known)}`}`,
  'run.unknownProvider': (p: { provider: string; known: string[] }) => `the provider ${p.provider} is not known; the run takes ${list(p.known)}`,
  'run.modelWithoutProvider': (p: { model: string }) => `the model ${p.model} needs a provider: name the provider of the run with it`,
  'run.unknownEffort': (p: { effort: string; provider: string; known: string[] }) =>
    `the effort ${p.effort} is not known${p.provider === '' ? '' : ` to ${p.provider}`}; ${p.known.length === 0 ? 'this provider takes none' : `it takes ${list(p.known)}`}`,
  /** `known` — what the account has, the nearest first: for the log (`wireRequireModel`), not listed in the text (BTN-2113); a lone `auto` is named (BTN-2856). */
  'chain.unknownModel': (p: { task: string; model: string; agent: string; account: string; known: string[] }) =>
    `chain: ${p.task} waits: the account ${p.account} does not have the model “${p.model}”${p.known.length === 1 && p.known[0] === 'auto' ? ', only “auto”' : ''}`,
  'chain.opencodeCopilot': () => 'OpenCode does not run on Copilot Free. Upgrade the Copilot plan, or pick another account in the session settings, and in Launch on the task’s card if it names this one, then resume the chain.',
  'chain.modelUnavailable': (p: { model: string; agent?: string }) => `The ChatGPT account cannot run ${p.model} through ${p.agent ?? 'OpenCode'}. Pick another launch profile or account in the session settings, or in Launch on the task’s card if it has its own: a new session then starts by itself.`,
  'account.opencodeCopilot': () => 'OpenCode does not run on Copilot Free: it needs a paid Copilot plan',
  'answer.moved': (p: { task: string }) => `answer: the session of ${p.task} has moved on since the question; the answer was not sent`,
  'answer.busy': (p: { task: string }) => `answer: the session of ${p.task} is working; answer once it waits`,
  'answer.closed': (p: { task: string }) => `${p.task} is already closed, so the message was not sent. Put what it asks into a new task.`,
  'answer.empty': () => 'answer: the reply is empty',
  'answer.machineOffline': (p: { task: string }) => `${p.task} is on a machine not connected to the hub now, so the message was not sent. Send it again once the machine is back.`,
  'answer.file': (p: { name: string }) => `answer: the file ${p.name} could not be saved`,
  'chats.unknown': () => 'This chat is gone. Open the project’s chats again.',
  'chats.archived': () => 'This chat is in the archive and only for reading. Start a new chat to go on.',
  'chats.noAccount': (p: { account: string }) => `The account ${p.account} is not on the machine with the project’s folder. Start a new chat with another Account.`,
  'chats.busy': () => 'The chat’s session is working. Send the message once it answers.',
  'chats.moved': () => 'The chat has gone on in another session since. Look at it again.',
  'chats.starting': () => 'The chat’s session is still starting. Send the message again in a moment.',
  'chats.noAnswer': () =>
    'Even Keel did not answer the send: it may be restarting. If the message reached the session, it shows in the chat and leaves the field; send it again only if it does not.',
  'chats.hasSession': () => 'This chat has a session now, so it cannot be deleted. Archive it instead.',
  'chats.noSession': () => 'This chat has no session yet, so there is nothing to continue. Send it a message instead.',
  'chats.noMachine': () => 'The machine with the project’s folder is not connected. Send the message once it is back.',
  'chats.forkOffline': (p: { machine: string }) => `This chat’s transcript is on ${p.machine}, which is not connected. Continue the chat once it is back.`,
  'chats.forkElsewhere': (p: { machine: string }) => `This chat’s transcript is on ${p.machine}. Pick ${p.machine} as the Machine to continue it.`,
  'chats.notInPool': () => 'This machine is not among the project’s machines. Start the chat on another Machine, or connect this one to the project.',
  'chats.noFolder': () => 'This machine has no folder of the project. Start the chat on another Machine, or give it the project’s folder on its page.',
  'dictation.off': () => 'This recording was not transcribed: “After you stop” is off or not filled in, see Settings → Dictation. Press the microphone again to dictate through the browser.',
  'dictation.quota': () => 'This recording was not transcribed: the quota of the model that hears recordings is used up. Press the microphone again: until the quota is back, the browser recognises the speech where it can.',
  'dictation.failed': () => 'This recording was not transcribed: the model that hears recordings did not answer. Press the microphone again: for a few minutes the browser recognises the speech where it can.',
  'dictation.refusedKey': () => 'This recording was not transcribed: the server refused the key. Enter a new one in Settings → Dictation. Press the microphone again: for a few minutes the browser recognises the speech where it can.',
  'dictation.format': (p: { format: string }) => `This recording was not transcribed: the browser recorded it as ${p.format}, which the model does not take. Press the microphone again to dictate through the browser.`,
  'dictation.empty': () => 'The recording is empty: press the microphone and speak.',
  'dictation.tooLong': () => 'This recording is too long to send. Dictate in parts of up to two minutes.',
  'dictation.liveQuota': () => 'Live dictation is off for a minute: Google’s quota is used up. Meanwhile the microphone works without it.',
  'dictation.liveKey': () => 'Google refused the key of live dictation: enter a new one in Settings → Dictation.',
  'dictation.liveFailed': () => 'Live dictation is off for a few minutes: Google did not answer. Meanwhile the microphone works without it.',
  'dictation.ownQuota': () => 'Live dictation is off for a minute: the quota of your own server is used up. Meanwhile the microphone works without it.',
  'dictation.ownKey': () => 'Your own server refused the key of live dictation: enter a new one in Settings → Dictation.',
  'dictation.ownFailed': () => 'Live dictation is off for a few minutes: your own server did not write the words down. Check it in Settings → Dictation. Meanwhile the microphone works without it.',
  'dictation.limit': () => 'Dictation stopped: it listens up to ten minutes at a time. The text is in the field; press the microphone again to go on.',
  'chain.queueHeldAway': (p: { name: string; machine: string; tasks: string[] }) =>
    `A place is free, but the chain waits: ${list(p.tasks)} stay with machine ${p.name}, which is off the link. Bring it back, or Reassign the tasks in the list below.`,
  'chain.currentFirst': (p: { task: string }) => `chain: ${p.task} is running and stays first`,
  'chain.stopPast': () => 'This time has passed. Pick a later one.',
  'chain.stopAboveRunning': (p: { task: string }) => `${p.task} is running: a stop goes only below the running tasks.`,
  'chain.stopGone': () => 'This stop is gone already.',
  'chain.fixReportMissing': (p: { task: string }) => `chain: the report of ${p.task} is gone, so a new session cannot be told what to fix; check main and resume`,
  'chain.briefMissing': (p: { task: string }) => `chain: the machine got no brief of ${p.task} from the hub, so a new session would start without the task; resume the chain for the hub to send it again`,
  'chain.interrupted': (p: { task: string }) => `chain: launch of ${p.task} was interrupted by a restart; check its session, then resume`,
  'chain.stepFailed': () => 'chain: the dispatcher failed on a step of this chain and paused it; resume the chain to try again',
  'chain.unchangedNotChecked': (p: { task: string }) =>
    `chain: the session of ${p.task} marked it as needing no change, but its folder could not be checked`,
  'chain.unchangedNotCompleted': (p: { task: string }) =>
    `chain: ${p.task} needs no change and its branch has nothing to merge, but it was not moved to done in the tracker`,
  'chain.machineNotLeft': (p: { task: string }) =>
    `chain: ${p.task} goes to another machine, but its session or folder on this one could not be cleaned up; resume the chain to try again`,
  // `to` — the machine or system the session named in its `CHANGE MACHINE:` line (BTN-2513), in its own words.
  'chain.staysWork': (p: { task: string; to: string }) =>
    `The session asks to move the task to ${p.to}, but its folder already has work, which a move would lose. Answer it in the chat.`,
  'chain.staysChosen': (p: { task: string; to: string }) =>
    `The session asks to move the task to ${p.to}, but you picked other machines for it. Change them in the task's card or answer in the chat.`,
  'chain.staysHere': (p: { task: string; to: string }) =>
    `The session asks to move the task to ${p.to}, where it runs already. Pick a machine in the task's card or answer in the chat.`,
  'chain.staysUnknown': (p: { task: string; to: string }) =>
    `The session asks to move the task to “${p.to}”: the project has no such machine or system. Pick one in the task's card or answer in the chat.`,
  'chain.staysMoved': (p: { task: string; to: string }) =>
    `The session asks to move the task to ${p.to}, but it was moved once already. Pick a machine in the task's card or answer in the chat.`,
  'chain.staysUnchecked': (p: { task: string; to: string }) =>
    `The session asks to move the task to ${p.to}, but its folder could not be checked for work. Answer it in the chat.`,
  'accept.asking': (p: { task: string }) =>
    `${p.task} was not closed: its session waits on a question. Answer it in the chat; Accept as answer is for a turn that ended without one.`,
  'accept.closed': (p: { task: string }) => `${p.task} is already done; its answer went on it as a comment.`,
  'accept.noMessage': (p: { task: string }) => `${p.task} was not closed: its session has written no message to take as the answer.`,
  'accept.ahead': (p: { task: string; count: number; main: string }) =>
    `${p.task} was not closed: its branch has ${p.count} commit(s) beyond ${p.main}, and closing it would lose them. Such work closes by a merge: ask the session in the chat to merge it.`,
  'accept.dirty': (p: { task: string; count: number }) =>
    `${p.task} was not closed: its worktree has ${p.count} file(s) left out of a commit, which the cleanup after Done would leave behind. Ask the session in the chat to commit and merge them or to remove them.`,
  'accept.notChecked': (p: { task: string }) => `${p.task} was not closed: its folder could not be checked for work beyond the main branch`,
  'accept.notCompleted': (p: { task: string }) =>
    `${p.task} was not closed: the tracker did not take the answer as a comment or did not move the task to done`,
  'chain.notRead': (p: { project: string }) => `chain: the tasks of ${p.project} are not read from the tracker yet; try again once it answers`,
  'chain.empty': (p: { project: string }) => `chain: ${p.project} has no task to run, not started`,
  'chain.emptyNone': () => 'it has no open tasks',
  'chain.emptyStatus': () => 'none of its open tasks is in a status the chain takes',
  'chain.emptyLabels': (p: { labels: string[] }) => `its ready tasks lack a required label (${list(p.labels)})`,
  'chain.emptyOutsiders': () => 'its ready tasks were opened by people outside the repository: "Into the chain" lets one in',
  'chain.emptyChanged': () => 'the author of a ready task, not a member of the repository, changed its text after the label: read it and press "Into the chain" to put the label on again',
  'chain.emptySkipped': () => 'all its ready tasks are skipped',
  'chain.emptyBlocked': () => 'its ready tasks are skipped or wait for blockers outside the chain',

  'order.notOpen': (p: { task: string }) => `chain: ${p.task} is not an open task of this chain`,
  'order.twice': (p: { task: string }) => `chain: ${p.task} appears twice`,
  'order.blocked': (p: { task: string; blocker: string }) => `chain: ${p.task} cannot go before ${p.blocker}, which blocks it`,
  'order.milestone': (p: { task: string; milestone: string; earlier: string; earlierMilestone: string }) =>
    `chain: ${p.task} in ${p.milestone} cannot go before ${p.earlier} in the earlier ${p.earlierMilestone}`,
  'order.cycle': (p: { path: string }) => `blocker cycle: ${p.path}`,
  'order.later': (p: { task: string; milestone: string; blocker: string; blockerMilestone: string }) =>
    `${p.task} in ${p.milestone} is blocked by ${p.blocker} in the later ${p.blockerMilestone}: move ${p.blockerMilestone} up in "Milestone order" of the tracker's window, or drop the link`,
  'order.against': (p: { path: string }) => `blockers go against the milestone order: ${p.path}; change "Milestone order" in the tracker's window or the links`,

  'cleanup.failed': () => 'cleanup failed',
  'cleanup.syncFailed': () => 'sync of the main branch failed',
  'cleanup.machineGone': () => "the task's machine was revoked: its worktree and branch stayed there, nothing was cleaned up",
  'cleanup.folderLeft': (p: ShownPath) => `the worktree folder ${p.path} was left behind, a process still holds it`,
  'cleanup.folderNotDeleted': (p: ShownPath) => `the worktree folder ${p.path} was left behind: it could not be deleted`,
  'cleanup.worktreeKept': (p: ShownPath) => `the worktree ${p.path} was kept`,
  'cleanup.branchKept': (p: { branch: string }) => `the branch ${p.branch} was kept`,
  'cleanup.originUnchecked': (p: { branch: string; remote?: string }) => `could not check the branch ${p.branch} on ${p.remote ?? 'origin'}`,
  'cleanup.originKept': (p: { branch: string; remote?: string }) => `the branch ${p.branch} was kept on ${p.remote ?? 'origin'}`,
  'cleanup.slotDirty': (p: ShownPath & { branch: string }) => `the slot ${p.path} was kept on ${p.branch}: it has uncommitted changes`,
  'cleanup.slotKept': (p: ShownPath & { branch: string }) => `the slot ${p.path} was kept on ${p.branch}`,
  'cleanup.slotTracked': (p: ShownPath & { count: number; first: string }) =>
    `${p.count === 1 ? '1 tracked file' : `${p.count} tracked files`} in the slot ${p.path} match the temporary files cleared after Done (${p.first}${p.count > 1 ? ' and more' : ''}): git keeps them, so they were left alone. Narrow the slot's cleanup patterns or stop tracking the files`,
  'cleanup.slotTempLeft': (p: ShownPath & { count: number; first: string }) =>
    `${p.count === 1 ? '1 file' : `${p.count} files`} of the slot ${p.path}'s temporary files could not be deleted (${p.first}${p.count > 1 ? ' and more' : ''}): a process still holds them. They go at the next Done in this slot`,
  'cleanup.sessionNotStopped': (p: { session: string }) => `its session ${p.session} was not stopped`,

  'git.missing': () => 'git does not start on the machine of Even Keel, and every task needs it: install git, then try again',
  'demo.exists': () => 'The demo is already here: open its project, or remove it to start anew',
  'git.noIdentity': () => 'git has no name and e-mail to commit with',
  'machines.noAddress': () => 'Set "Hub address for machines" in the settings first: the connection string carries it',
  'machines.unknown': () => 'There is no such machine, or its connection string was revoked',
  'machines.requestGone': () => 'This request to join is no longer waiting: it expired, or another tab decided it. Run the join on the machine again if it still should join',
  'machines.notJoined': () => 'The machine has not joined yet: run the join command with its connection string on it first',
  'machines.noRoot': () => 'The machine has no folder of projects: add one on the machine itself, the command is on its page',
  'machines.folderUnknown': (p: { folder: string }) => `${p.folder} is no longer among the machine's folders of projects`,
  'machines.folderMissing': (p: { folder: string }) => `${p.folder} is not on the machine's disk now, so projects cannot be cloned into it: connect its disk first`,
  'machines.folderMain': (p: { folder: string }) => `${p.folder} is the machine's main folder of projects: make another folder the main one first`,
  'machines.folderHolds': (p: { folder: string; projects: string }) => `${p.folder} holds projects connected to the machine (${p.projects}): it stays in the list while they are there`,
  'machines.foldersOld': (p: { name: string }) => `Machine ${p.name} runs an older Even Keel that keeps only one folder of projects: update it first`,
  'machines.unknownProject': () => 'There is no such project here',
  'machines.memoryOwn': () => "The hub's own machine keeps the hub's copies of every project's memory: there is no folder to bind on it",
  'machines.badSettings': () => "The machine's settings in the project are not commands and servers: reload the page and set them again",
  'machines.folderTaken': (p: { name: string; owner: string }) => `The project's folder is already served by machine ${p.name}: if that machine is gone, take the folder over from it`,
  'machines.notTaken': () => 'No other machine holds this project\'s folder now: there is nothing to take over',
  'machines.offline': (p: { name: string }) => `Machine ${p.name} is not connected to the hub now: sign in there once it is back`,
  'machines.buffered': (p: { name: string }) =>
    `Machine ${p.name} hears nothing from the hub: a proxy on the way holds its stream back, and till it lets go the hub sends it nothing`,
  'machines.tooLarge': (p: { name: string }) =>
    `Machine ${p.name} cannot send its state to the hub: it is over the link's limit of 8 MB, and till it goes the hub waits for no answer from it; the machine's log names the largest parts`,
  'machines.accountsOffline': (p: { name: string }) => `Machine ${p.name} is not connected to the hub now: change its accounts once it is back`,
  'machines.accountNotOnHub': (p: { name: string; account: string; project?: string }) =>
    `${p.account} is signed in only on machine ${p.name}: pick it under “Profile and account” in the project's settings. Even Keel's own account is the hub's: for that, add it on the hub first or link it to a hub account`,
  'machines.accountHeld': () => 'Even Keel is on this account already: which folder of the machine runs it is picked with “Link to a hub account”',
  'machines.linkOtherAgent': (p: { name: string; account: string; hub: string }) =>
    `${p.account} on machine ${p.name} cannot be linked to ${p.hub}: a link joins accounts of one agent only`,
  'machines.linkOtherAccount': (p: { name: string; account: string; hub: string }) =>
    `${p.account} on machine ${p.name} cannot be linked to ${p.hub}: they are signed in to different accounts, and one's limits would show under the other. Pick the hub's account of the same sign-in`,
  'machines.linkOutgrown': (p: { name: string; account: string; hub: string }) =>
    `The link of ${p.account} on machine ${p.name} to ${p.hub} is dropped: this folder is signed in to another account now. The machine runs ${p.hub} in a folder of its own account, if it has one`,
  'machines.updateFailed': (p: { name: string; to: string }) =>
    `Machine ${p.name} did not update to the hub's ${p.to}: the update failed and the machine runs its build as before. Its log is logs/update.log on the machine; "Update" on its page tries again`,
  'machines.updateDirty': (p: { name: string; to: string }) =>
    `Machine ${p.name} did not update to the hub's ${p.to}: its checkout has changes in tracked files. Commit or drop them there, then press "Update" on its page`,
  'machines.updateManual': (p: { name: string; to: string }) =>
    `Machine ${p.name} cannot update itself to the hub's ${p.to}: no service manager runs it, or it is neither a git checkout nor a global npm install. Install the hub's build there by hand`,
  'machines.updateRefused': (p: { name: string; to: string; stuck: 'failed' | 'dirty' | 'manual' }) =>
    `Machine ${p.name} takes no work: it speaks another protocol than the hub, and ${
      p.stuck === 'dirty' ? `it does not update to the hub's ${p.to}, since its checkout has changes in tracked files. Commit or drop them there: it then updates by itself`
        : p.stuck === 'manual' ? `it cannot update itself to the hub's ${p.to}. Install the hub's build there by hand`
          : `its update to the hub's ${p.to} failed. Its log is logs/update.log on the machine; install the hub's build there by hand`
    }`,
  'machines.noUpdate': (p: { name: string }) =>`Machine ${p.name} has nothing to update to: it runs the hub's build, speaks another protocol, or the hub has no build it can move to`,
  'machines.transcriptOffline': (p: { name: string }) => `The session runs on machine ${p.name}, which is not connected to the hub now: its transcript opens once the machine is back`,
  // `agent` and `folder` of these sign-ins (BTN-2560): absent from a machine of an older version.
  'machines.accountAbsent': (p: { account: string; machine: string; name: string; agent?: string }) =>
    `The account ${p.account} is not signed in on ${p.name === '' ? 'this machine' : `machine ${p.name}`}: sign in to it there or pick another account for the machine`,
  'machines.profileAgent': (p: { task: string; agent: string; account: string; accountAgent: string; machine: string; name: string }) =>
    `${p.name === '' ? 'The machine' : `Machine ${p.name}`} does not take ${p.task}: the profile there runs on ${p.agent}, and the account ${p.account} is of ${p.accountAgent}. Pick both of one agent in the project's settings, section Machines, or on the machine's Accounts page`,
  'machines.accountSignedOut': (p: { account: string; machine: string; name: string; agent?: string; folder?: string; paused?: boolean }) =>
    `The project's account ${p.account} is signed out on ${p.name === '' ? 'this machine' : `machine ${p.name}`}, or its login there has run out: sign in to it there${p.paused ? ', and the chain goes on by itself' : ''}`,
  'machines.copyMissing': (p: { title: string; agent: string; machine: string; name: string; state: 'downloading' | 'consent' | 'failed' }) => {
    const where = p.name === '' ? 'the machine' : `machine ${p.name}`
    if (p.state === 'downloading') return `Waiting for ${where} to download the checked copy of ${p.title}: the chain goes on by itself once it is there`
    if (p.state === 'consent') return `Waiting for the checked copy of ${p.title} on ${where}. Download it here in Settings → Providers and models, and the machine downloads its own after it; or set its CLI version to Yours there`
    return `There is no checked copy of ${p.title} on ${where}, and its download did not go through: see the machine's log, or set its CLI version to Yours in Settings → Providers and models`
  },
  'pool.noGit': () => 'git is not installed on the machine: install it there, then Retry',
  'pool.notRepository': (p: { folder: string }) => `There is no git repository in ${p.folder} on the machine: name an empty folder, and the project is cloned into it, or the folder its clone is in`,
  'pool.hubNoRemote': () => 'The project\'s repository here has no remote: a machine elsewhere gets its work only through one, so add a remote first',
  'pool.hubNoRepository': (p: { repo: string }) =>
    `There is no repository of the project here in ${p.repo}, so there is nothing to clone onto the machine: name the folder of its clone on the machine, or set its folder on the Repository tab to a clone here`,
  'pool.hubNoRepositoryTaken': (p: { folder: string }) => `The repository in ${p.folder} is taken as the project's as it is: there is no repository of the project here to compare its remotes with`,
  'pool.remotesMissing': (p: { folder: string; names: string }) =>
    `This clone lacks remotes the project has on the hub: ${p.names}. Work pushed from it reaches only the remotes it has; Add remotes adds these`,
  'pool.remotesRefused': (p: { folder: string; names: string }) =>
    `git did not add the remotes ${p.names} to ${p.folder} on the machine: a remote of that name is there with another address, so rename it there, then press Add remotes again`,
  'pool.folderNoRemote': (p: { folder: string }) => `The repository in ${p.folder} on the machine has no remote: a machine elsewhere gets its work only through one, so add one there, then Retry`,
  'pool.addRemoteFirst': (p: { name: string }) =>
    `The project has no remote yet: its repository lives only on ${p.name}. Add a remote to its folder there and push the main branch to it, then connect this machine again`,
  'pool.hubNoFolder': (p: { name: string }) =>
    `The hub has no folder of the project: it lives on ${p.name}. Turn the hub on with its switch on the project's tab “Machines”, which asks for the folder`,
  'pool.addressTaken': (p: { remote: string }) => `There is something in the repository at ${p.remote} already: give an empty one`,
  'pool.sendFailed': (p: { remote: string }) => `git did not send the project to ${p.remote}: check the address and the git access of the machine that has the project, then Retry`,
  'pool.outdated': (p: { name: string }) => `${p.name} runs another version of Even Keel and cannot do this: update it on its page, then try again`,
  'pool.otherProjectFolder': (p: { folder: string }) => `${p.folder} is the folder of another project: name another folder`,
  'pool.otherRemote': (p: { folder: string; remote: string }) => `The repository in ${p.folder} is not this project's: none of its remotes is ${p.remote}`,
  'pool.noBranch': (p: { folder: string; branch: string }) => `The repository in ${p.folder} has no branch ${p.branch}: fetch it there (git fetch), then Retry`,
  'pool.dirtyBranch': (p: { folder: string; branch: string; current: string | null }) =>
    `The repository in ${p.folder} stands ${p.current === null ? 'on a detached HEAD' : `on ${p.current}`}, not on the project's main branch ${p.branch}, and has uncommitted changes: commit them or put them aside there, then Retry, and Even Keel switches it`,
  'pool.switchFailed': (p: { folder: string; branch: string; current: string | null }) =>
    `The repository in ${p.folder} could not go ${p.current === null ? '' : `from ${p.current} `}to the project's main branch ${p.branch}: switch it there by hand, then Retry`,
  'pool.packagesInstalling': (p: { names: string }) => `The project's packages are still installing on the machine (${p.names}): Retry in a minute`,
  'pool.packagesUnready': (p: { names: string }) => `The project's packages are not ready on the machine (${p.names}): open the project packages and finish them, then Retry`,
  'pool.packagesNoTracker': (p: { server: string }) =>
    `No package of the project brings its tracker's MCP server ${p.server} on the machine: turn one on in the project's packages or turn on "Task description in the prompt", then Retry`,
  'pool.serverMissing': (p: { names: string }) => `The machine has no command of these servers of the project's packages: ${p.names}. Install it there, or set the server's command for this machine in the project's tab "Machines", then Retry`,
  'pool.noPush': (p: { remote: string }) => `The machine may not push to ${p.remote}: give its git account the right to push to the repository, then Retry`,
  'pool.folderNotEmpty': (p: { folder: string }) => `${p.folder} on the machine is not empty: a clone goes only into an empty folder, so name another one`,
  // Short: it stands in the strip under the folder field, which already shows the folder.
  'pool.foreignRepo': (_: { folder: string; remote: string }) => 'This folder holds another project. Name another folder',
  // `root` names every folder of projects there; `command` adds this one, the page shows it to copy (`addFolderOf`).
  'pool.outside': (p: { folder: string; root: string; command?: string }) =>
    p.command === undefined
      ? `${p.folder} is outside the machine's folder of projects ${p.root}: Even Keel touches nothing on the machine outside it, so name a folder inside it`
      : `${p.folder} is in none of the machine's projects folders (${p.root}): name a folder inside one, or add this one with a command on the machine itself`,
  'pool.ownMachine': () => 'This is the hub\'s own machine: its folder of the project is the one on the Repository tab',
  'pool.notInPool': () => 'The machine is not in this project\'s pool: connect it first',
  'pool.offline': (p: { name: string }) => `Machine ${p.name} is not connected to the hub now: Retry once it is back`,
  'git.identityBlank': () => 'git needs both a name and an e-mail to commit with',
  'git.identityFailed': () => 'git could not write the name and e-mail into its global config',
  'git.initFailed': (p: { path: string }) => `git could not make ${p.path} a repository`,
  'git.ignoreUnknown': (p: { repo: string; dir: string }) => `git: cannot tell whether ${p.repo} ignores ${p.dir}`,
  'git.remoteDenied': (p: { remote: string }) => `git has no access to ${p.remote}: sign git in on the machine of Even Keel (Git Credential Manager) or check the address`,
  'git.remoteHostKey': (p: { remote: string; host: string; command: string }) =>
    `SSH does not know the server ${p.host} yet: run this once in a terminal of the user Even Keel runs as and accept the fingerprint`,
  'git.remoteSshKey': (p: { remote: string }) =>
    `the server of ${p.remote} took no SSH key: add the key of the user Even Keel runs as to your account there, or use the HTTPS address`,
  'git.remoteNotFound': (p: { remote: string }) => `there is no repository at ${p.remote}: check the address; a private repository answers the same to a git that is not signed in`,
  'git.remoteNetwork': (p: { remote: string }) => `git could not reach ${p.remote}: check the network and the address, then try again`,
  'git.remoteFailed': (p: { remote: string }) => `git could not read ${p.remote}`,
  'git.remoteShape': () => 'this is not a git address: paste one like https://example.com/owner/repo.git or git@example.com:owner/repo.git',
  'git.cloneStopped': () => 'the clone was cancelled',
  'git.noRemoteBranch': (p: { remote: string; branch: string }) =>
    `${p.remote} has no branch ${p.branch}, the project's main branch: push it there, or set the right one in the project's "Main branch", then Retry`,
  'git.cloneBroken': (p: { percent?: number }) =>
    `the connection broke off ${p.percent === undefined ? 'during the clone' : `at ${p.percent}% of the clone`}: check the network and press Retry, the clone starts over`,
  'git.lfsMissing': (p: { path: string; remote: string; command: string }) =>
    `the server has no LFS file ${p.path}: it was never uploaded. Run this in a clone that has it, then press Retry`,
  'git.lfsFailed': (p: { path: string }) => `git LFS did not download ${p.path}: press Retry, the clone stays and only its LFS files are downloaded`,
  'git.checkoutFailed': () => 'the repository was cloned, but git could not write out its files',
  'job.busy': () => 'another project is being created right now: wait until it is done, or cancel it',
  'job.unknown': () => 'this work is no longer there: it was finished or cancelled',
  'job.notFailed': () => 'nothing to repeat: the work has not failed',
  'job.packagesUnready': (p: { packages: string[] }) => `the project's packages are not ready: ${list(p.packages)}. Open Tools of the project to see why`,
  'git.failed': (p: { step: GitStep; subject: string; repo: string }) => `git: could not ${GIT_STEPS[p.step](p.subject)} ${p.repo}`,
  'git.noBranch': (p: { project: string; branch: string; repo: string }) =>
    `git: ${p.repo} has no branch ${p.branch}, the main branch of ${p.project}; create it or name the right one in the project's settings`,
  'git.found': (p: { project: string; branch: string | null }) =>
    `the folder of ${p.project} has become a git repository${p.branch === null ? '' : ` on the branch ${p.branch}`}: turn git on, and its tasks will work on branches of their own`,
  'git.wrongBranch': (p: { project: string; branch: string; current: string | null; repo: string }) =>
    `git: ${p.repo} stands ${p.current === null ? 'on a detached HEAD' : `on ${p.current}`}, not on ${p.branch}, the main branch of ${p.project}; switch it to ${p.branch} or name the right branch in the project's settings`,
  'branch.taken': (p: { branch: string }) =>
    `the main checkout cannot go to ${p.branch}: another worktree has it checked out; pick another branch or free that worktree first`,
  'branch.dirty': (p: { branch: string; current: string | null }) =>
    `the main checkout cannot go ${p.current === null ? '' : `from ${p.current} `}to ${p.branch}: its uncommitted changes conflict with that branch; commit them or put them aside first`,
  'branch.switchFailed': (p: { branch: string; current: string | null }) =>
    `the main checkout could not go ${p.current === null ? '' : `from ${p.current} `}to ${p.branch}; nothing was changed`,
  'branch.busy': (p: { project: string }) => `the main branch of ${p.project} does not change while its task is in work: wait for the task to end`,
  'branch.noRepo': (p: { project: string }) => `the folder of ${p.project} is not a git repository with a commit: its branches cannot be read`,
  'branch.machineOffline': (p: { project: string; name: string }) =>
    `the main branch of ${p.project} does not change while machine ${p.name} of its pool is not connected: wait for it, or turn it off in the project's Machines`,
  'branch.machineFailed': (p: { project: string; name: string }) => `the folder of ${p.project} on machine ${p.name} did not move to the new branch; nothing was changed`,

  'sync.alias': (p: { exit: number }) => `git sync exited with ${p.exit}`,
  'sync.merging': (p: { repo: string }) => `a merge is under way in ${p.repo}; finish or abort it there, nothing else is merged meanwhile`,
  'sync.notMain': (p: { repo: string; branch: string; main: string }) =>
    `sync: ${p.repo} is on ${p.branch || 'a detached HEAD'}, not ${p.main}; switch it to ${p.main}`,
  'sync.fetch': (p: { remote: string }) => `sync: could not fetch ${p.remote}`,
  'sync.merge': (p: { remote: string; main: string }) => `sync: ${p.remote}/${p.main} does not merge cleanly into ${p.main}, merge it by hand`,
  'sync.push': (p: { remote: string; main: string }) => `sync: could not push ${p.main} to ${p.remote}`,
  'sync.checkRed': (p: { main: string; command: string; code: number }) =>
    `sync: ${p.main} merged with commits of another machine fails the project's check (${p.command} exited with ${p.code}); it is not pushed, merge it by hand`,
  'landing.noBase': (p: { main: string }) => `landing: no commit of ${p.main} before the session's merge was found; push ${p.main} by hand`,
  'landing.notReset': (p: { main: string; commit: string }) =>
    `landing: ${p.main} could not be rolled back to ${p.commit}, before the session's merge`,
  // Without `commits` the detail, `git log --oneline` of them, follows the colon `joined` puts.
  'landing.foreign': (p: { main: string; commits?: string }) =>
    `landing: rolling ${p.main} back would drop commits made after the session's merge${p.commits === undefined ? '' : `: ${p.commits}`}`,
  'landing.refused': (p: { task: string; main: string }) => `the landing of ${p.task} into ${p.main} of the remote was refused`,
  'landing.exhausted': (p: { task: string; main: string; rounds: number }) =>
    `${p.task} came back from its landing into ${p.main} of the remote ${p.rounds} times, and its session is not told again`,
  'landing.notWaiting': (p: { task: string }) => `${p.task} does not wait for the remote any more: it landed, left the chain or was closed`,
  'landing.notClosed': (p: { task: string }) => `${p.task} was not closed without pushing: the tracker did not move it to done`,
  'git.readOnly': (p: { profile: string; url: string }) =>
    `the token of the profile ${p.profile} may not push to ${p.url}: give the token write access to the repository's contents in Trackers and CI`,

  'forward.busy': (p: { into: string }) => `${p.into} is working, landing or cleaning up after a task; the release branch goes in once it is quiet`,
  'forward.notOnBranch': (p: { repo: string; branch: string; current: string }) =>
    `${p.repo} is on ${p.current || 'a detached HEAD'}, not ${p.branch}; the release branch waits`,
  'forward.dirty': (p: { repo: string }) => `${p.repo} has uncommitted changes; the release branch waits`,
  'forward.fetch': (p: { from: string }) => `could not fetch the branch of ${p.from}`,
  'forward.conflict': (p: { from: string; into: string; files: string[] }) =>
    `the branch of ${p.from} conflicts with ${p.into} in ${p.files.join(', ') || 'unknown files'}; the merge is aborted and waits for a merge by hand or "Resolve with the agent"`,
  'forward.noConflict': (p: { from: string }) => `the branch of ${p.from} holds no conflict for an agent to resolve`,
  'forward.agent': (p: { from: string; task: string }) => `${p.task} resolves the carry of ${p.from}; the release branch waits for it`,
  'forward.failed': (p: { from: string; into: string }) =>
    `git could not merge the branch of ${p.from} into ${p.into}, though no file conflicts; fix what git's message names, then press "Carry now"`,
  'forward.notRelease': (p: { project: string }) => `${p.project} merges into no other project`,
  'forward.foreign': (p: { from: string; into: string }) =>
    `${p.from} and ${p.into} share no remote, and neither checkout is a clone of the other; nothing is fetched — in "Merges into" of ${p.from} pick a project of the same repository`,

  'ci.noToken': (p: { kind: CiKind }) => `no profile has a token for this CI: add a ${FORGES[p.kind]} profile in Settings → Trackers and CI`,
  'ci.denied': (p: { ci: string; status: number }) => `${p.ci}: the token was refused (HTTP ${p.status}); it needs read access to the repository's actions`,
  'ci.rerunDenied': (p: { ci: string; status: number }) =>
    `${p.ci}: the token was refused a rerun (HTTP ${p.status}); it needs to write the repository's actions: "Actions: write" on GitHub, the Developer role on GitLab`,
  'ci.rerunUnsupported': (p: { ci: string }) => `${p.ci} cannot rerun jobs through its API`,
  'ci.dispatchDenied': (p: { ci: string; status: number }) =>
    `${p.ci}: the token was refused a start of a workflow (HTTP ${p.status}); it needs to write the repository's actions: "Actions: write" on GitHub, the Developer role on GitLab`,
  'ci.http': (p: { ci: string; status: number }) => `${p.ci}: the API answered HTTP ${p.status}`,
  'ci.unreachable': (p: { ci: string }) => `${p.ci}: the API did not answer`,
  'ci.actionsOff': (p: { ci: string }) => `${p.ci}: Actions are turned off in the repository's settings`,
  'intake.denied': (p: { ci: string; status: number }) => `${p.ci}: the token was refused (HTTP ${p.status}); it needs to read and write the repository's issues`,
  'chain.noTrackerMcp': (p: { project: string; server: string }) =>
    `the chain of ${p.project} starts no task: "Task description in the prompt" is off and no package brings the tracker's MCP server ${p.server}`,
  'chain.packagesNotReady': (p: { project: string; packages: string[] }) =>
    `the chain of ${p.project} starts no task: its package${p.packages.length === 1 ? '' : 's'} ${list(p.packages)} ${p.packages.length === 1 ? 'is' : 'are'} not installed, failed to install, lost ${p.packages.length === 1 ? 'its' : 'their'} files on this host or lack${p.packages.length === 1 ? 's' : ''} a key; fix that in the project's packages, and the chain goes on by itself`,
  'ci.notTaken': (p: { ci: string; commit: string }) => `${p.ci}: no runner took ${p.commit}`,
  'ci.fixFailed': (p: { task: string; commit: string }) => `CI is red on main at ${p.commit}, the push of the fix ${p.task}; the chain waits for you`,
  'ci.cannotCreate': (p: { commit: string }) => `CI is red on main at ${p.commit}, and the tracker cannot create a task to fix it`,
  'ci.fixNotCreated': (p: { commit: string }) => `CI is red on main at ${p.commit}; the task to fix it was not created`,
  'ci.fixNotStarted': (p: { commit: string }) => `CI is red on main at ${p.commit}; the session to fix it was not started`,
  'check.fixNotStarted': (p: { commit: string }) => `The project's check fails on main at ${p.commit}; the session to fix it was not started`,
  'check.fixFailed': (p: { task: string; commit: string }) => `The project's check fails on main at ${p.commit}, the push of the fix ${p.task}; the chain waits for you`,
  'check.cannotCreate': (p: { commit: string }) => `The project's check fails on main at ${p.commit}, and the tracker cannot create a task to fix it`,
  'check.fixNotCreated': (p: { commit: string }) => `The project's check fails on main at ${p.commit}; the task to fix it was not created`,
  'afterGreen.offBranch': (p: { branch: string; on: string | null }) =>
    p.on === null ? `the main checkout is on no branch, not on ${p.branch}` : `the main checkout is on ${p.on}, not on ${p.branch}`,
  'afterGreen.pastCommit': (p: { head: string }) => `the main checkout is at ${p.head}, past the green commit`,
  'afterGreen.notForwarded': (p: { head: string; why: 'dirty' | 'merging' | 'notFastForward' }) =>
    p.why === 'dirty'
      ? `the main checkout has uncommitted changes and stays at ${p.head}, not at the green commit`
      : p.why === 'merging'
        ? `a merge is under way in the main checkout, at ${p.head}, so it is not brought up to the green commit`
        : `the main checkout at ${p.head} has commits the green one lacks, so it cannot be brought up to it`,
  'afterGreen.failed': (p: { command: string; code: number; commit: string }) =>
    `"${p.command}" after the green main at ${p.commit} exited with code ${p.code}; main stays green, the service log has the output`,

  'slot.dirty': (p: ShownPath) => `the slot ${p.path} has uncommitted changes; commit or remove them`,
  'slot.busy': (p: ShownPath & { sessions: string[] }) => `the slot ${p.path} is in use by ${list(p.sessions)} mid-turn; let it finish or stop it`,
  'slot.noneFree': (p: { task: string }) => `git: no slot is free, ${p.task} was not started; free one, then resume`,
  'slot.waiting': (p: { task: string }) => `${p.task} waits for a free slot and starts by itself`,
  'slot.busyStart': (p: { slot: string; sessions: string[]; task: string }) =>
    `the slot ${p.slot} is in use by ${list(p.sessions)} mid-turn, ${p.task} was not started; let it finish or stop it, then resume`,
  'slot.stopFailed': (p: { session: string; owner: string; slot: string; task: string }) =>
    `the session ${p.session} of ${p.owner} in the slot ${p.slot} was not stopped, ${p.task} was not started`,
  'folder.busy': (p: { tasks: string[]; task: string }) =>
    `the project's folder is in use by the session of ${list(p.tasks)} mid-turn; ${p.task} starts once that turn ends`,
  'folder.stopFailed': (p: { session: string; owner: string; task: string }) =>
    `the session ${p.session} of ${p.owner} in the project's folder was not stopped, ${p.task} was not started`,

  'setup.failed': (p: { task: string; command: string; code: number }) =>
    `setup: "${p.command}" before the start of ${p.task} exited with code ${p.code}; the session was not started, fix it and resume`,
  'setup.held': (p: { task: string; command: string; code: number; by: 'file' | 'folder'; holders: string[] }) =>
    `setup: "${p.command}" before the start of ${p.task} exited with code ${p.code} on a busy file; ${p.by === 'file' ? 'it is held by' : 'these were started with the folder'}: ${list(p.holders)}; the session was not started, close them and resume`,

  'agent.uncheckedVersion': (p: { title: string; installed: string; checked: string }) =>
    `${p.title} ${p.installed} is installed, Even Keel was last checked against ${p.checked}; a part of it may not work until it is adapted`,
  'agent.daemonVersion': (p: { title: string; account: string; running: string; wanted: string }) =>
    `The ${p.title} daemon of ${p.account} runs ${p.running}, not the checked ${p.wanted}: its sessions run on ${p.running} until no session of the account is live, then Even Keel restarts it`,
  'cliCheck.waiting': (p: { title: string; version: string; account: string }) =>
    `The check of ${p.title} ${p.version} waits for the account ${p.account} to have no live session: stop the chains on it`,
  'cliCheck.running': (p: { title: string; version: string; account: string }) =>
    `${p.title} ${p.version} is being checked on the account ${p.account}; chain sessions on it wait for the check to end`,
  'cliCheck.passed': (p: { title: string; version: string }) => `${p.title} ${p.version} passed the check on this machine`,
  'cliCheck.failed': (p: { title: string; version: string }) => `${p.title} ${p.version} failed the check on this machine`,
  'cliCheck.interrupted': (p: { title: string; version: string }) =>
    `The check of ${p.title} ${p.version} was cut short by a stop of Even Keel; it runs again once the account has no live session`,
  'cliCheck.busy': (p: { account: string }) => `the CLI check is running on the account ${p.account}; try again once it ends`,
  'cliCheck.chainWaits': (p: { task: string; account: string }) =>
    `the CLI check is running on the account ${p.account}; ${p.task} starts as soon as it ends`,

  'claude.startFailed': (p: { task: string; cwd: string; recovery?: ClaudeRecovery }) => `claude: could not start ${p.task} in ${p.cwd}`,
  // `service` — Even Keel runs as a system service (BTN-687); a pause written before it has none. `script` — the `.ps1` a
  // Windows service's command runs (EKR-87). The command itself is the page's (`web/src/pages/trustRecovery.ts`).
  'claude.untrusted': (p: { task: string; folder: string; platform: string; user: string; service?: boolean; recovery?: ClaudeRecovery; script?: string }) =>
    `Claude Code does not trust ${p.folder}. Run the command and press Check again and resume`,
  // `file` and `reason` came with EKR-87; a pause written before it has only the folder.
  // `retry` — a step of a job (BTN-2438): its window has Retry, not a pause's button.
  'claude.trustWriteFailed': (p: { folder: string; file?: string; reason?: 'access' | 'invalid'; retry?: boolean }) =>
    p.file === undefined ? `Could not save Claude Code trust for ${p.folder}. Fix the account's .claude.json and press Check again and resume`
    : `Could not save Claude Code trust: ${p.reason === 'invalid' ? `${p.file} is damaged` : `no access to ${p.file}`}. Fix it and press ${p.retry === true ? 'Retry' : 'Check again and resume'}`,
  'claude.resumeFailed': (p: { task: string; cwd: string; recovery?: ClaudeRecovery }) => `claude: could not resume ${p.task} in ${p.cwd}`,
  'claude.notShown': (p: { task: string }) => `claude: ${p.task} was started but did not show up in claude agents`,
  'claude.resumedNotShown': (p: { task: string }) => `claude: ${p.task} was resumed but did not show up in claude agents`,
  'claude.stopFailed': (p: { agent: string }) => `claude: could not stop ${p.agent}`,
  'claude.stillRunning': (p: { agent: string }) => `claude: ${p.agent} was told to stop but is still running`,
  'claude.signOutFailed': (p: { account: string }) => `claude: could not sign out of ${p.account}`,
  'claude.daemonStopFailed': (p: { account: string }) => `claude: could not stop the daemon of ${p.account}`,
  'claude.daemonStatusFailed': (p: { account: string }) => `claude: could not read the daemon version of ${p.account}`,
  'claude.statusNotJson': () => 'claude: the CLI answered the sign-in check in an unexpected form (auth status is not JSON)',
  'claude.statusNotObject': () => 'claude: the CLI answered the sign-in check in an unexpected form (auth status is not an object)',
  'claude.statusNoFlag': () => 'claude: the CLI answered the sign-in check in an unexpected form (auth status has no loggedIn flag)',

  'codex.startFailed': (p: { task: string; cwd: string }) => `codex: could not start ${p.task} in ${p.cwd}`,
  'codex.resumeFailed': (p: { task: string; cwd: string }) => `codex: could not resume ${p.task} in ${p.cwd}`,
  'codex.pluginsFailed': (p: { task: string; account: string }) => `codex: could not install the plugins of ${p.task} into ${p.account}`,
  'codex.hooksUntrusted': (p: { task: string; package: string }) =>
    `codex: Codex does not trust the hooks of the package ${p.package}, so ${p.task} would run without the check before a merge and the context reminders`,
  'codex.trustWriteFailed': (p: { folder: string; file: string }) =>
    `Could not mark ${p.folder} trusted in ${p.file}: without it Codex skips the folder's Protection rules. Fix the file or its access and resume`,
  'codex.serverTaken': (p: { task: string; server: string; file: string }) =>
    `codex: ${p.file} has its own [mcp_servers.${p.server}] entry, under the name of a package's server, so ${p.task} was not started`,
  'codex.otherThread': (p: { task: string; asked: string; got: string }) =>
    `codex: ${p.task} was resumed as ${p.asked} but came up as the new thread ${p.got}`,
  'codex.unknownSession': (p: { session: string }) => `codex: Even Keel did not start the session ${p.session}`,
  'codex.stillRunning': (p: { session: string }) => `codex: the turn of ${p.session} was killed but is still running`,
  'codex.statusUnreadable': () => 'codex: the CLI answered the sign-in check in an unexpected form (login status printed neither "Logged in" nor "Not logged in")',
  'codex.signOutFailed': (p: { account: string }) => `codex: could not sign out of ${p.account}`,

  'opencode.startFailed': (p: { task: string; cwd: string }) => `opencode: could not start ${p.task} in ${p.cwd}`,
  'opencode.resumeFailed': (p: { task: string; cwd: string }) => `opencode: could not resume ${p.task} in ${p.cwd}`,
  'opencode.otherSession': (p: { task: string; asked: string; got: string }) =>
    `opencode: ${p.task} was resumed as ${p.asked} but came up as the session ${p.got}`,
  'opencode.unknownSession': (p: { session: string }) => `opencode: Even Keel did not start the session ${p.session}`,
  'opencode.pluginsNotLoaded': (p: { task: string; plugins: string[] }) =>
    `opencode: ${p.task} was stopped: OpenCode did not load ${list(p.plugins)}, a part of Protection and the checks. Look for a plugin of the same name in the project's .opencode folder, then resume`,
  'opencode.pluginsOutdated': (p: { task: string; plugins: string[] }) =>
    `opencode: ${p.task} was not started: ${list(p.plugins)} has plugins only for OpenCode 1, and OpenCode 2 would run the session without them. Update the package or turn it off in the project, then resume`,
  'opencode.copyFailed': (p: { account: string }) =>
    `opencode: ${p.account} was not moved to OpenCode 2: its history could not be copied first, and the move has no way back. Check the free space on the disk, then try again`,
  'opencode.keyFailed': (p: { account: string }) => `opencode: could not replace the key of ${p.account}`,
  'opencode.signOutFailed': (p: { account: string }) => `opencode: could not sign out of ${p.account}`,
  'opencode.stillRunning': (p: { session: string }) => `opencode: the turn of ${p.session} was killed but is still running`,
  'opencode.streamError': () => 'OpenCode reported a stream error and is waiting. Send a reply to retry, or choose “New session”.',

  'copilot.startFailed': (p: { task: string; cwd: string }) => `copilot: could not start ${p.task} in ${p.cwd}`,
  'copilot.binaryMissing': (p: { bin: string }) =>
    `Copilot CLI could not be started: “${p.bin}” is not a program Even Keel can run`,
  'copilot.modelUnavailable': (p: { model: string }) => `Copilot cannot use the model “${p.model}”. Change its launch profile's model, or pick another profile in the session settings or in Launch on the task’s card: a new session then starts by itself.`,
  'copilot.apiUnreachable': () => 'Copilot could not reach the Copilot API to load its models. Check the network of Even Keel’s machine and, behind a proxy, HTTPS_PROXY in its environment, then choose “New session”.',
  'copilot.notSignedIn': () => 'Copilot is not signed in on this machine. Run “gh auth login” as the user Even Keel runs as, or add a Copilot account with its own token on the Accounts page, then choose “New session”.',
  'copilot.turnFailed': (p: { exitCode: number }) => `Copilot ended its turn with exit code ${p.exitCode} and did not say why. Check that the account may use Copilot CLI (its plan and the organization’s policy), then choose “New session”.`,
  'copilot.resumeFailed': (p: { task: string; cwd: string }) => `copilot: could not resume ${p.task} in ${p.cwd}`,
  'copilot.unknownSession': (p: { session: string }) => `copilot: Even Keel did not start the session ${p.session}`,
  'copilot.stillRunning': (p: { session: string }) => `copilot: the turn of ${p.session} was killed but is still running`,

  'account.unknown': (p: { key: string }) => `claude: there is no account ${p.key}`,
  'account.alreadyActive': (p: { key: string }) => `claude: ${p.key} is already active`,
  'account.removing': (p: { account: string }) => `claude: ${p.account} is being removed; keep it first`,
  'account.needsLogin': (p: { account: string; agent?: string; folder?: string }) => `claude: ${p.account} needs a login first`,
  'account.globalKept': () => "Claude Code's own account cannot be removed from here",
  'account.activeKept': () => 'claude: the active account cannot be removed; switch to another one first',
  'account.sharedPool': (p: { agent: string }) =>
    `the shared settings pick this account as their account on ${AGENT_NAMES[p.agent] ?? p.agent}; pick another one there first`,
  'account.projectPool': (p: { agent: string; projects: string[] }) =>
    `the settings of projects ${list(p.projects)} pick this account as their account on ${AGENT_NAMES[p.agent] ?? p.agent}; pick another one there first`,
  'account.signInRunning': () => 'claude: a sign-in into this account is running',
  'account.usedByApp': (p: { app: string }) => `claude: ${p.app} uses this account; switch it to another one first`,
  'account.codexApp': () => 'codex: the apps run on Claude Code; a Codex account is not given to one',
  'account.codexHomeKept': () => "Codex's own account cannot be removed from here",
  'account.secondFree': (p: { account: string }) =>
    `The free ChatGPT sign-in was refused: ${p.account} already holds it across Codex and OpenCode. The new folder was signed out and removed; sign in with a paid account`,
  'account.sameFree': (p: { account: string }) =>
    `ChatGPT: the sign-in went through as ${p.account}, the free account already here in this agent; the new folder was signed out and removed and nothing was added. To add another account, sign in with a paid one`,
  'account.alreadyAdded': (p: { account: string }) =>
    `${p.account} is already added and signed in here: the new sign-in was signed out and removed, nothing was added`,
  'account.otherSignIn': (p: { expected: string; got: string }) =>
    `Signed in as ${p.got}, but this folder is ${p.expected}: the sign-in was refused and the folder kept as it was. Sign in as ${p.expected}, in a private browser window or after signing out of ${p.got} on the site`,
  'account.extraFree': (p: { account: string }) =>
    `A second free ChatGPT account next to ${p.account} across Codex and OpenCode is held. Sign in with a paid account to start sessions here`,
  'account.notRemoving': (p: { key: string }) => `claude: ${p.key} is not being removed`,
  'account.settingsEdited': (p: { account: string; count: number }) =>
    `In ${p.account}, ${p.count === 1 ? 'a setting was' : `${p.count} settings were`} changed directly; the changes stay there until you choose what to do with each`,
  'account.settingsNoEdit': (p: { account: string; key: string }) => `claude: ${p.account} has no change of "${p.key}" to resolve any more; reload the page`,
  'account.settingsNoOwn': (p: { account: string; key: string }) => `claude: ${p.account} keeps no "${p.key}" of its own any more; reload the page`,
  'account.settingsUnreadable': (p: { file: string }) => `claude: ${p.file} is not a JSON object, so nothing was made shared and the file was left as it is; fix the file and try again`,
  'account.remoteNoSignIn': (p: { key: string }) => `claude: ${p.key} is not signed in with claude.ai, and Remote Control runs only on such a sign-in`,
  'account.apiKeyInvalid': () => 'claude: an API key is one word of more than 20 characters, like sk-ant-api03-…',
  'account.apiKeyRejected': () => "claude: Anthropic doesn't accept this key: it is wrong, revoked or its organization is disabled",
  'account.apiKeyUnchecked': (p: { reason: string }) => `claude: could not check the key with Anthropic (${p.reason}); try again later`,
  'account.codexKeyInvalid': () => 'codex: an OpenAI API key is one word of more than 20 characters, like sk-proj-…',
  'account.codexKeyRejected': () => "codex: OpenAI doesn't accept this key: it is wrong, revoked or its project is disabled",
  'account.codexKeyUnchecked': (p: { reason: string }) => `codex: could not check the key with OpenAI (${p.reason}); try again later`,
  'account.openRouterKeyRejected': () => "opencode: OpenRouter doesn't accept this key: it is wrong, revoked or disabled",
  'account.openRouterKeyUnchecked': (p: { reason: string }) => `opencode: could not check the key with OpenRouter (${p.reason}); try again later`,
  'account.openRouterManagementKey': () =>
    "opencode: this is an OpenRouter management key, and sessions can't run on it: paste an API key here, and add the management key to the account with Management key in the row's ⋯ menu",
  'account.managementKeyRejected': () =>
    "opencode: OpenRouter doesn't tell the balance to this key: paste a management key from OpenRouter's settings (Management keys)",
  'account.managementKeyUnchecked': (p: { reason: string }) => `opencode: could not read the balance with this key from OpenRouter (${p.reason}); try again later`,
  'account.managementKeyNotOpenRouter': () => 'opencode: a management key reads the balance only of an account on an OpenRouter key',
  'account.copilotTokenInvalid': () =>
    'copilot: Copilot CLI takes a fine-grained personal access token (github_pat_…) with the Copilot Requests permission, or an OAuth token (gho_…); a classic ghp_ one it refuses',
  'account.copilotTokenRejected': () => "copilot: GitHub doesn't accept this token: it is wrong, expired or revoked",
  'account.copilotTokenUnchecked': (p: { reason: string }) => `copilot: could not check the token with GitHub (${p.reason}); try again later`,
  'account.keyNotHeld': (p: { agent: string }) =>
    `${p.agent}: this account's key is not kept in its folder (the agent's own folder or a script that gives the key), so it is not replaced from here`,
  'account.keyOtherProvider': (p: { provider: string }) =>
    `opencode: the account holds a key of ${PROVIDER_NAMES[p.provider] ?? p.provider}; a key of another provider is another account: add it as one`,
  'account.keyOtherOrganization': (p: { agent: string }) =>
    `${p.agent}: the key is of another organization than the account's, so it is another account: add it as one; the old key stays`,
  'account.cloudNotReady': (p: { cloud: string }) => `claude: accounts on ${p.cloud} are not supported yet`,
  'account.cloudFieldInvalid': (p: { field: string }) => `claude: ${p.field} is one word, without spaces`,
  'account.tokenInvalid': () => 'claude: a long token is one word starting with sk-ant-oat01-, as claude setup-token prints it',
  'account.tokenRejected': (p: { reason: string }) => `claude: the check turn on the token failed, nothing was changed: ${p.reason}`,
  'account.tokenOtherAccount': (p: { expected: string }) =>
    `claude: the token was issued by another account than ${p.expected}, so it was not kept and nothing was changed. Get a new one signed in to claude.ai as ${p.expected}, in a private browser window or after signing out on the site`,
  // `folder` — the key of that account's folder, where the page's button puts the token.
  'account.tokenAccountHere': (p: { account: string; folder: string }) =>
    `claude: the token was issued by ${p.account}, which is already added here, so it was not kept and nothing was changed. Keep it for ${p.account}, or get a new one signed in to claude.ai as another account`,
  'account.cloudCheckFailed': (p: { reason: string }) => `claude: the check turn on the cloud failed, nothing was added: ${p.reason}`,
  // `key` — the account's name, shown as the entry's subject; `reset` — the CLI's own words; `machine` — elsewhere (BTN-2677).
  'eventLog.tokenSpent': (p: { key: string; window?: SpentWindow; reset?: string; machine?: string }) =>
    `the token${p.machine === undefined ? '' : ` on "${p.machine}"`} is kept, but the account's ${p.window === undefined ? 'usage' : SPENT_WINDOWS[p.window]} limit is spent${p.reset === undefined ? '' : `: it resets ${p.reset}`}`,
  'cloud.bedrockModelDenied': () =>
    "Amazon Bedrock refuses Anthropic's models to this AWS account: request access in the Bedrock console in its region. A new account with no payment history only AWS Support opens",
  'cloud.bedrockPayment': () =>
    'AWS finds no valid payment method on this account (INVALID_PAYMENT_INSTRUMENT): add one in the AWS Billing console, then try again',
  'cloud.awsCredentials': (p: { user: string; home: string }) =>
    `No valid AWS credentials for the user Even Keel runs as${whose(p)}: sign in again (aws sso login) or give the keys. The service does not see another Windows user's files`,
  'cloud.awsTimeout': (p: { user: string; home: string }) =>
    `AWS credentials took too long to resolve for the user Even Keel runs as${whose(p)}: check the profile, the network and the proxy, or give the keys in the account`,
  'cloud.bedrockRegion': () =>
    "Amazon Bedrock does not serve this model on demand in the account's region: pin an inference profile (us.anthropic.…) or its ARN in the account's models, or pick a region that serves it",
  'cloud.throttled': () =>
    'Amazon Bedrock throttles the requests and has no known reset time, so the session stopped: answer it later from the chat, or raise the quota in AWS Service Quotas',
  'cloud.gcpCredentials': (p: { user: string; home: string }) =>
    `No valid Google Cloud credentials for the user Even Keel runs as${whose(p)}: run gcloud auth application-default login as that user or give a key file. The service doesn't see another Windows user's files`,
  'cloud.vertexModel': () =>
    "Vertex AI finds no such Claude model in the account's region: enable it in Model Garden, or pick the global region or the model's own one in the account's model regions",
  'cloud.vertexQuota': () =>
    "Vertex AI refuses for quota (429) with no reset time: the session stopped. A new project's Claude quota is often zero: raise it in Cloud Quotas. Trial credits don't pay for Claude, a paid billing does",
  'cloud.vertexBilling': () => 'The Google Cloud project has no billing enabled: link a paid billing account to it, then try again',
  'cloud.vertexApi': () => 'The Vertex AI API (aiplatform.googleapis.com) is not enabled in the project: enable it in the Google Cloud console, then try again',
  'cloud.vertexPermission': () =>
    'The Google Cloud credentials may not call Vertex AI in this project: grant them the Vertex AI User role (aiplatform.endpoints.predict)',
  'account.foundryEndpoint': () =>
    'claude: give the Foundry resource as its bare name (my-resource) or its full address https://my-resource.services.ai.azure.com/anthropic',
  'account.foundryModels': () => 'claude: a Foundry account needs at least one model: the deployment name from the Foundry portal',
  'cloud.azureCredentials': (p: { user: string; home: string }) =>
    `No Microsoft Entra ID sign-in for the user Even Keel runs as${whose(p)}: run az login as that user, or give the account an API key`,
  'cloud.foundryRefused': () =>
    "Microsoft Foundry refuses the account's credentials: give a new API key or token, or grant the sign-in the Cognitive Services User role on the resource",
  'cloud.foundryDeployment': () =>
    "Microsoft Foundry finds no such deployment: give the account's models the deployment names exactly as the Foundry portal shows them",
  'cloud.foundrySubscription': () =>
    'The Azure subscription cannot use Claude: it needs pay-as-you-go with Marketplace access (not trial, student, credit or CSP), in East US 2 or Sweden Central',
  'cloud.foundryUnreachable': () =>
    'Microsoft Foundry did not answer: check the resource name in the Azure portal, or give its full address',
  'cloud.foundryThrottled': () =>
    'Microsoft Foundry throttles the requests with no known reset time, so the session stopped: answer it later from the chat, or raise the deployment\'s quota',
  'account.renewChainsRunning': (p: { projects: string[] }) =>
    p.projects.length > 1
      ? `Chains ${list(p.projects)} are running: stop them, then sign in again`
      : `Chain ${list(p.projects)} is running: stop it, then sign in again`,
  'account.sessionsBusy': (p: { sessions: string[] }) =>
    `Sessions are in the middle of a turn (${list(p.sessions)}): sign in again once they finish`,
  'account.homeGone': (p: { key: string }) => `the account folder ${p.key} is gone`,
  'account.activeGone': (p: { key: string }) => `claude: the active account folder ${p.key} is gone; switch to another account, then resume`,
  'account.signingIn': () => 'claude: sign-in is in progress; resume once it is done',
  'account.reading': (p: { paused?: boolean }) =>
    `the accounts are still being read after the start; ${p.paused ? 'the chain goes on by itself' : 'try again'} in a few seconds`,
  // `paused` — the text is a chain's pause: only there does anything go on by itself (BTN-2746).
  'account.signedOut': (p: { account?: string; agent?: string; folder?: string; paused?: boolean }) =>
    `${p.account === undefined ? 'claude: not signed in; sign in on the Accounts page' : `${p.account} is not signed in; sign in to it`}${p.paused ? ', and the chain goes on by itself' : ''}`,
  'account.planLapsed': (p: { account: string; paused?: boolean }) =>
    `Claude Code can't use the plan of ${p.account}: it ran out or is unpaid. Renew it on claude.ai or switch the project to another account or an API key${p.paused ? '; the chain retries within an hour' : ''}`,
  'account.copilotOff': (p: { account?: string; paused?: boolean }) =>
    `GitHub refuses Copilot${p.account === undefined ? '' : ` for ${p.account}`}: it is turned off or there is no subscription. Check Copilot's settings on GitHub${p.paused ? '; the chain goes on by itself' : ''}`,
  'account.loginExpired': (p: { account: string; agent?: string; folder?: string; paused?: boolean }) =>
    `the login of ${p.account} has run out; sign in to it again${p.paused ? ', and the chain goes on by itself' : ''}`,
  'account.keyRejected': (p: { account: string; agent?: string; folder?: string }) =>
    `the provider doesn't accept the API key of ${p.account}; replace it on the Accounts page, then resume`,
  'account.keyRejectedOutside': (p: { account: string }) =>
    `the provider doesn't accept the API key of ${p.account}; put a working key where the folder takes it from (its settings or the environment), then resume`,

  'login.none': () => 'claude: no sign-in is running',
  'login.running': () => 'claude: a sign-in is already running',
  'login.timeout': (p: { minutes: number }) => `claude: sign-in did not finish in ${p.minutes} min`,
  'login.startFailed': () => 'claude: could not start the sign-in',
  'agent.copyMissing': ({ title, latest }: { title: string; agent?: string; downloading?: boolean; latest?: boolean }) => `Waiting for the ${latest ? 'latest' : 'checked'} copy of ${title}. Download it, or set its CLI version to Yours in Settings → Providers and models.`,
  'agent.copyFailed': ({ title }: { title: string }) => `Could not download ${title}. CLI version was changed to Yours. Try downloading again.`,
  'agent.installRunning': ({ title }: { title: string }) => `${title} is being installed. Wait until it ends.`,
  'agent.installNone': ({ title }: { title: string }) => `${title} cannot be installed here from a terminal. Download Even Keel's copy instead.`,
  'agent.installFailed': ({ title }: { title: string }) => `The installer of ${title} did not finish. Its output is above.`,
  'agent.opencodeMoving': () => 'OpenCode is being moved to OpenCode 2. New turns wait till it ends; the chain goes on by itself.',
  'openCodeMove.none': () => 'There is no OpenCode 1 to move here.',
  'openCodeMove.running': () => 'OpenCode is already being moved to OpenCode 2 here.',
  'openCodeMove.manual': () => 'OpenCode cannot be moved from the page here. Run the commands of the window by hand.',
  'openCodeMove.oldBuild': ({ name }: { name: string }) => `Update Even Keel on machine ${name} first: its version cannot move OpenCode.`,
  'openCodeMove.copyFailed': () => 'OpenCode\'s history could not be copied, so nothing was removed. Check the free space on the disk, then try again.',
  'openCodeMove.removeFailed': () => 'OpenCode 1 could not be removed, so it stays. The installer\'s output says why.',
  'openCodeMove.inUse': () => 'A program holds the file of OpenCode 1. Close the OpenCode you have open, then try again.',
  'openCodeMove.restored': ({ version }: { version: string }) => `OpenCode 2 could not be installed; OpenCode ${version} is back. The installer's output says why.`,
  'openCodeMove.lost': ({ version }: { version: string }) => `OpenCode 2 could not be installed, and OpenCode ${version} could not be put back. Run: npm install -g opencode-ai@${version}`,
  'openCodeMove.failed': () => 'The move to OpenCode 2 broke off.',
  'login.codexMissing': () => 'Codex CLI is not found. Install it:\n\n```sh\nnpm install -g @openai/codex\n```',
  'login.claudeMissing': () => 'Claude Code CLI is not found. Install it:\n\n```sh\ncurl -fsSL https://claude.ai/install.sh | bash\n```\n\nOn Windows, in PowerShell:\n\n```powershell\nirm https://claude.ai/install.ps1 | iex\n```',
  'login.opencodeMissing': () => 'OpenCode CLI is not found. Install it:\n\n```sh\nnpm install -g @opencode/cli\n```',
  'login.copilotMissing': () => 'Copilot CLI is not found. Install it:\n\n```sh\nnpm install -g @github/copilot\n```',
  'login.method': (p: { method: string; known: string[] }) => `there is no way to sign in "${p.method}" here; there are: ${list(p.known)}`,
  // The exit code is only in the log (`logEnd`): the person gets what the CLI said last.
  'login.exited': (_: { code: string }) => 'claude: sign-in did not finish',
  'login.setupFailed': (p: { dir: string }) => `claude: signed in, but could not set up the folder ${p.dir}`,
  'login.noTerminal': () => 'claude: claude setup-token cannot run here, paste a token instead',
  'login.noToken': () => 'claude: claude setup-token ended without a token; run it in a terminal and paste the token',
  'login.tokenRefused': () => 'claude: claude setup-token refused the code',

  'app.unknown': (p: { app: string }) => `claude: there is no app ${p.app}`,
  'app.alreadyUses': (p: { app: string; account: string }) => `claude: ${p.app} already uses ${p.account}`,
  'app.chatsOpen': (p: { app: string; count: number }) =>
    `claude: ${p.app} has ${p.count} Claude ${p.count === 1 ? 'chat' : 'chats'} open; close ${p.count === 1 ? 'it' : 'them'} first`,
  'vscode.noFile': () => 'vscode: the VS Code settings file is only looked for on Windows, macOS and Linux',
  'vscode.notJson': () => 'vscode: settings.json is not plain JSON (comments or trailing commas?); Even Keel does not rewrite it',
  'vscode.notObject': () => 'vscode: settings.json is not a JSON object',

  'usage.notJson': () => 'the answer is not JSON',
  'usage.notObject': () => 'the answer is not a JSON object',
  'usage.turns': (p: { value: string }) => `num_turns is ${p.value}, not 0`,
  'usage.cost': (p: { value: string }) => `total_cost_usd is ${p.value}, not 0`,
  'usage.isError': () => 'the answer is an error',
  'usage.noResult': () => 'the answer has no result text',
  'usage.noLimits': () => 'the subscription answer has no limit lines: the usage service did not answer (rate limit or expired token)',
  'usage.noSession': () => 'no readable "Current session" line',
  'usage.noWeek': () => 'no readable "Current week (all models)" line',
  'usage.callFailed': () => 'the call failed',
  'usage.noRollout': () => 'no Codex session of this account has reported its limits yet',
  'usage.chatGptExpired': () => "the ChatGPT sign-in's access token expired; start a session or renew the account's sign-in",
  'usage.chatGptRevoked': () => "the ChatGPT sign-in was revoked, for example after a plan change; renew the account's sign-in",
  'usage.chatGptUnread': () => "ChatGPT's usage answer has no readable limit windows",
  'usage.chatGptSpendCap': () =>
    "This seat's monthly credit limit in the workspace is spent; the account waits for the next month. Ask the workspace owner to raise it, or pick another account for the project.",
  'usage.claudeSpendLimit': () =>
    "This Claude seat's monthly spend limit is reached or its extra usage is off; the account waits for the next month. Ask the admin to raise the limit, or pick another account for the project.",
  'usage.openCodeNone': () => "no ChatGPT, Copilot or Go subscription: OpenCode's free models and other API keys have no limits to read",
  'usage.goKeyExpired': () => 'The OpenCode Go key expired or was revoked. Create a new key in OpenCode Console and use “Replace key”.',
  'account.goKeyRejected': () => 'OpenCode Console refused this key. Create a new key in OpenCode Console and try again.',
  'usage.goUnread': () => 'OpenCode Go did not return three readable limit windows',
  'account.goKeyUnchecked': (p: { reason: string }) => `Could not check the key with OpenCode Console (${p.reason}); try again later`,
  'usage.copilotMachine': () => "Even Keel could not read this machine's Copilot sign-in; add a Copilot account with its own token to read its allowance",
  'usage.copilotUnlimited': () => 'the Copilot plan has no monthly limit',
  'usage.sessionsOnly': () =>
    'No full sign-in polls this account’s limits, on the hub or a machine: they come only from its sessions, without a model’s own week or an early reset. Sign in to it fully on the hub.',
  'usage.tokenWindowsDiffer': () =>
    'This token’s sessions report other limit windows than the account’s poll, so the hub shows the poll. The token may be of another account: issue a new one signed in to this account.',
  'usage.copilotUnread': () => "GitHub's Copilot answer has no readable allowance",
  'usage.copilotNoQuota': () => 'GitHub did not provide a Copilot allowance for this account; check its plan on GitHub',
  'usage.copilotBillingEmpty': () => 'GitHub returned no Copilot usage data; check its billing page',
  'usage.copilotSignIn': () => 'GitHub refused the Copilot sign-in; sign in again',
  'usage.planRead': () => 'the token may not read its Copilot usage: give it the "Plan" permission (read) in GitHub\'s settings of the token',

  'prompt.empty': (p: { before: string; value: string }) => `prompt: the session prompt has nothing to put after "${p.before}" (got ${p.value}); check the task in the tracker and the project's settings, then resume`,

  'share.tooLarge': (p: { size: string; limit: string }) => `the file is ${p.size} GB, and Even Keel gives a session's file up to ${p.limit} GB: take it on the session's machine`,

  'request.tooLarge': (p: { limit: number }) =>
    `the request is larger than ${sizeShown(p.limit, { kb: 'KB', mb: 'MB' })}, the limit of this action: shorten the text or move a part of it into an attached file`,
  'request.proxyTooLarge': () =>
    'a proxy in front of Even Keel did not let the file through: raise its request size limit (client_max_body_size in nginx) or attach a smaller file',
  'request.noAnswer': () => 'Even Keel did not answer: it may be restarting. Try again in a moment.',
  'request.notJson': () => 'request body is not JSON',
  'request.notObject': () => 'request body must be an object',
  'request.required': (p: { field: string }) => `${p.field} is required`,
  'request.taskId': () => 'task must look like ABC-12',
  'request.taskList': () => 'order must be a list of task ids',
  'request.projectList': () => 'order must be a list of projects',
  'request.milestoneList': () => 'order must be a list of milestone names',

  'task.noTracker': (p: { task: string }) => `no connected tracker serves ${p.task}`,
  'task.cannotReady': (p: { task: string }) => `the tracker of ${p.task} can neither put the required label on it nor move it to Todo`,
  'task.cannotUnready': (p: { task: string }) => `the tracker of ${p.task} can neither take the required label off it nor move it to a backlog status`,
  'task.unreadyLive': (p: { task: string }) => `${p.task} has a live session: stop it or let it finish, then move the task to the backlog`,
  'task.inBacklog': (p: { task: string }) => `${p.task} is in the backlog already`,
  'task.cannotRelabel': (p: { task: string }) => `the tracker of ${p.task} cannot change labels`,
  'task.relabelFailed': (p: { task: string }) => `could not change labels of ${p.task}`,
  'task.labelGroup': (p: { task: string; label: string }) => `"${p.label}" is a label group in Linear and cannot be put on ${p.task}; pick a label inside the group`,
  'task.pastBacklog': (p: { task: string }) => `${p.task} is no longer in a backlog status`,
  'task.cannotAnswer': (p: { task: string }) => `the tracker of ${p.task} takes no comments: write the answer in the tracker, then press "Into the chain"`,
  'task.notAsking': (p: { task: string }) => `${p.task} no longer waits for an answer: it was answered or moved meanwhile, and nothing was written`,
  'task.answerFailed': (p: { task: string }) => `the answer was not written to ${p.task}, and nothing else was changed`,
  'task.answerKept': (p: { task: string }) => `the answer is on ${p.task} as a comment and will not be written twice, but the task is not back in the chain`,
  'task.cannotMoveMilestone': (p: { task: string }) => `the tracker of ${p.task} cannot change its milestone`,
  'tracker.noProject': (p: { project: string }) => `no connected tracker serves the project ${p.project}`,
  'search.rateLimited': (p: { tracker: string; minutes?: number }) =>
    `${p.tracker} refused the search for its rate limit; ${p.minutes === undefined ? 'try again in a minute' : `try again in ${p.minutes} min`}. The list shows what the page holds.`,
  'search.failed': (p: { tracker: string }) => `${p.tracker} did not answer the search; the list shows what the page holds.`,
  // `feed` — the feed's `feedLabel` (BTN-2096): a project may read two trackers of one kind.
  'search.titleOnly': (p: { tracker: string; feed?: string }) => `${p.tracker}${p.feed === undefined ? '' : ` (feed ${p.feed})`}: titles only`,
  'changelog.cannotList': (p: { project: string }) => `changelog: the tracker of ${p.project} cannot list the tasks of a milestone`,
  'changelog.empty': (p: { milestone: string }) => `changelog: ${p.milestone} has no done task to write a draft from`,
  'changelog.noAgent': (p: { project: string }) => `changelog: the agent of the account ${p.project} runs on cannot write a draft`,
  'changelog.failed': (p: { project: string }) => `changelog: the agent did not write the draft of ${p.project}`,
  'changelog.limitSpent': (p: { account: string; window?: SpentWindow; until?: string }) =>
    `changelog: the ${p.window === undefined ? 'usage' : SPENT_WINDOWS[p.window]} limit of the account “${p.account}” is spent${p.until === undefined ? '' : ` until ${p.until}`}, the draft is not written. Wait for the reset or pick another account in Project settings → Sessions.`,
  'changelog.unnoticed': (p: { milestone: string; tasks: string[] }) =>
    `changelog: the agent found nothing a user would notice in the done tasks of ${p.milestone} (${list(p.tasks)}), so the section has no entry`,
  'changelog.noDraft': (p: { milestone: string }) => `changelog: ${p.milestone} has no draft yet`,
  'changelog.released': (p: { milestone: string; tag: string }) => `changelog: the section of ${p.milestone} is released as ${p.tag} and is not changed`,
  'changelog.nothingNew': (p: { milestone: string }) => `changelog: every done task of ${p.milestone} is already in the draft`,
  'changelog.notOnBranch': (p: { branch: string; current: string }) =>
    `changelog: the main checkout is on ${p.current || 'a detached HEAD'}, not on ${p.branch}; the changelog is not written`,
  'changelog.dirty': (p: { file: string }) => `changelog: ${p.file} has uncommitted changes in the main checkout; the changelog is not written`,
  'changelog.commitFailed': (p: { file: string }) => `changelog: git could not commit ${p.file}`,

  ...STARTUP_NOTICES,
  'link.buffered': () => 'link: the connection to the hub opens and nothing comes over it: a proxy on the way seems to hold the stream back',
  'link.token': () => "link: the hub does not take this machine's connection token: it was revoked or belongs to another hub",
  'link.version': () => 'link: the hub and this machine run different versions of Even Keel and do not talk to each other',
  'link.tooLarge': () => "link: this machine's state is over the hub's limit of 8 MB and does not reach the hub",
  'machine.commandFailed': (p: { command: string; error: string }) => `machine: the machine could not run ${p.command}: ${p.error}`,
  'machine.commandRefused': (p: { command: string; reason: 'project' | 'folder' }) =>
    `machine: the machine refused ${p.command}: ${p.reason === 'project' ? 'it did not agree to serve this project' : "the folder is outside the project's agreed ones"}`,
  'machine.commandInterrupted': (p: { command: string }) => `machine: the machine stopped in the middle of ${p.command} and does not run it again`,
  'machine.commandUndelivered': (p: { command: string; size: string }) =>
    `machine: ${p.size} did not reach the machine with ${p.command}: the connection broke each time, and it is not sent again`,
  'machine.answerTooLarge': (p: { size: string; limit: string }) =>
    `machine: the machine's answer of ${p.size} is over the link's limit of ${p.limit} and does not reach the hub`,
  'machine.lockLost': (p: { command: string }) => `machine: the machine went off the link during ${p.command}; the sync of main is tried again once it is back`,
  'machine.readLate': (p: { seconds: number }) => `The session's machine did not answer in ${p.seconds} s. Try again; if it repeats, see on the machine's page whether it is connected`,
  'machine.queryLost': (p: { command: string }) => `machine: the machine went off the link before it answered ${p.command}; it is asked again later`,
  'machine.away': (p: { command: string; task: string }) => `machine: ${p.task} is on a machine not connected to the hub now: its ${p.command} waits for that machine and never runs on another`,
  'reassign.notHeld': (p: { task: string }) => `reassign: ${p.task} is not held by a machine elsewhere: there is nothing to move`,
  'reassign.machineOnline': (p: { task: string; machine: string }) => `reassign: ${p.task} is on ${p.machine}, which is connected: the chain goes on with it there`,
  'reassign.noRemote': (p: { task: string }) => `reassign: the project's repository has no remote, so ${p.task}'s branch cannot reach another machine`,
  'reassign.notPushed': (p: { task: string; branch: string; machine: string }) =>
    `reassign: ${p.branch} is not on the remote: ${p.machine} went away before pushing it. Bring that machine back, or finish ${p.task} there`,
  'reassign.remoteUnknown': (p: { task: string; error: string }) => `reassign: could not ask the remote whether ${p.task}'s branch is there: ${p.error}. Try again once the remote answers`,
  'reassign.notRestored': (p: { task: string; branch: string; error: string }) =>
    `reassign: the machine could not bring ${p.branch} of ${p.task} from the remote: ${p.error}`,
  'packages.unknown': (p: { name: string }) => `packages: there is no package ${p.name}`,
  'packages.exists': (p: { name: string }) => `packages: ${p.name} is already in the catalog`,
  'packages.builtIn': (p: { name: string }) => `packages: ${p.name} is built into Even Keel: every project has it, it is neither turned off nor removed; each of its features has its own setting`,
  'packages.busy': (p: { name: string }) => `packages: ${p.name} is being installed; wait until it is done`,
  'packages.noMarketplace': (p: { marketplace: string }) => `packages: Claude Code knows no marketplace ${p.marketplace}`,
  'packages.noPlugin': (p: { plugin: string; marketplace: string }) => `packages: the marketplace ${p.marketplace} has no plugin ${p.plugin}`,
  'packages.installInClaude': (p: { plugin: string }) =>
    `packages: ${p.plugin} comes from outside its marketplace's folder; install it in Claude Code first (claude plugin install ${p.plugin}), then here`,
  'packages.copyFailed': (p: { name: string }) => `packages: could not copy the plugin ${p.name}`,
  'packages.lost': (p: { name: string; version: string }) =>
    `packages: the files of ${p.name} ${p.version} are gone on this host; press Install at the package in the catalog`,
  'packages.lostMarketplace': (p: { name: string; version: string; marketplace: string }) =>
    `packages: the files of ${p.name} ${p.version} are gone on this host, and Claude Code here lacks its marketplace ${p.marketplace}; add it, then press Install at the package in the catalog`,
  'packages.npmFailed': (p: { spec: string; code?: string }) => `packages: npm could not install ${p.spec}${p.code === undefined ? '' : ` (${NPM_TROUBLE[npmTrouble(p.code)](p.code)})`}`,
  'huly.clientInstalling': () => 'huly: the Huly client is being installed, a minute or two; Huly projects wait for it',
  'huly.clientFailed': () => 'huly: npm could not install the Huly client; Huly projects wait until it is retried',
  'packages.marketplaceUpdate': (p: { marketplace: string }) => `packages: claude plugin marketplace update ${p.marketplace} failed`,
  'packages.marketplaceAdd': (p: { marketplace: string }) => `packages: claude plugin marketplace add could not add ${p.marketplace}`,
  'packages.marketplaceCliMissing': () => 'Even Keel cannot find Claude Code',
  'packages.noOwnMarketplace': (p: { dir: string }) => `packages: ${p.dir} has no .claude-plugin/marketplace.json`,
  'packages.upToDate': (p: { name: string }) => `packages: ${p.name} is already the latest version`,
  'packages.updated': (p: { name: string; version: string }) => `packages: ${p.name} is updated to ${p.version}; running tasks stay on the version they started with`,
  'packages.updatedDependencies': (p: { name: string; version: string; changed: number }) =>
    `packages: ${p.name} is updated to ${p.version}, with ${p.changed} dependencies changed; the log names them; running tasks stay on the version they started with`,
  'packages.badServer': (p: { name: string }) => `packages: the server ${p.name} needs either a command or a url`,
  'packages.badName': (p: { name: string }) => `packages: ${p.name} is not a name for a server: letters, digits, - and _ only`,
  'packages.keyName': (p: { name: string }) => `packages: ${p.name} is not a variable name`,
  'packages.keyValue': (p: { name: string }) => `packages: the value of ${p.name} may hold neither a line break nor a single quote`,
  'packages.unknownKey': (p: { name: string }) => `packages: no package or tracker reads ${p.name}`,
  'packages.port': (p: { port: number }) => `packages: the MCP gateway cannot listen on 127.0.0.1:${p.port}, another program holds the port`,
  'browser.installing': () => 'browser: the browser is being downloaded to this machine, once',
  'browser.offline': () => 'browser: the browser could not be downloaded, cdn.playwright.dev is out of reach; Even Keel tries again every 10 minutes',
  'browser.installFailed': () => "browser: the browser could not be downloaded, the reason is in Even Keel's log; Even Keel tries again every 10 minutes",
  'browser.noLibraries': (p: { library: string; command: string }) => `browser: the browser cannot start, Linux lacks ${p.library}; run on this machine: ${p.command}`,
  'browser.noTab': (p: { name: string }) => `This session has no open tab ${p.name}: a tab closes after 15 minutes without use. Ask the session to open the page again`,
  'browser.tabClosed': (p: { name: string }) => `The tab ${p.name} was closed. Ask the session to open the page again`,
  'browser.restarting': (p: { name: string }) => `Even Keel on the computer of the tab ${p.name} is restarting. Try again in a minute`,
  'browser.tabCrashed': (p: { name: string }) => `The page in the tab ${p.name} crashed. Ask the session to open it again`,
  'browser.stuck': (p: { name: string }) => `The page in the tab ${p.name} does not react to input. Open the tab again; if it still stands, ask the session to reload the page`,
  'browser.consentGone': () => 'This request is no longer open: it is answered, or the session closed its tab',
  'browser.noSession': () => 'The tabs of this session cannot be shown: Even Keel did not start it, or it has ended',
  'browser.machineOffline': (p: { name: string }) => `The tab is on machine ${p.name}, which is not connected to the hub now: it opens once the machine is back`,
  'browser.machineOld': (p: { name: string }) => `Machine ${p.name} runs another version of Even Keel, which cannot show its tabs: update Even Keel on it`,
  'browser.sitesOldMachine': (p: { name: string }) => `Machine ${p.name} runs an older Even Keel, which cannot show its browser’s site data: update it in Machines`,
  'browser.sitesOffline': (p: { name: string }) => `Machine ${p.name} of this browser is not connected: its site data can be read and cleared once it is back`,
  'browser.appOldSites': () => 'This Even Keel app is older than the Site data window: update the app, then open it again',
  'browser.noPicture': (p: { name: string }) => `The picture of the tab ${p.name} did not come in time. Open the tab again`,
  'browser.channelLost': (p: { name: string }) => `The connection to the tab ${p.name} broke off. Open the tab again`,
  'browser.choiceGone': () => 'The page no longer waits for these files: it went on, or the session answered it. Press its upload button again',
  'browser.oneFile': () => 'The page takes one file here: choose one',
  'browser.dropGone': () => 'The page changed before the files reached it. Drop them again',
  'browser.filesTooLarge': (p: { limit: number }) => `One upload takes ${megabytes(p.limit)} MB at most: choose fewer files or smaller ones`,
  'browser.uploadBroken': (p: { name: string }) => `${p.name} did not arrive whole: choose it again`,
  'browser.fileGone': () => "This file is no longer there: it was moved or deleted. Look for it in the session's folder, in .temp/downloads",
  'browser.appOffline': () => 'The file is on your computer, and the Even Keel app there is not connected: open the app and try again',
  'browser.fileMachineOffline': () => 'The file is on a machine that is not connected to the hub now: it can be saved once the machine is back',
  'browser.noEngine': () => 'There is no browser on the machine of this session yet, so nothing can be opened in a tab',
  'browser.noFolder': () => 'This session has no folder on its machine now, so its files cannot be opened',
  'browser.fileOutside': (p: { file: string }) => `${p.file} is outside the folder of the session, and only its own files are opened`,
  'browser.noFile': (p: { file: string }) => `There is no file ${p.file} in the folder of the session any more`,
  'browser.notPage': (p: { file: string }) => `${p.file} is no page: a tab shows .html, .htm, .xhtml and .svg files`,
  'browser.tabsFull': (p: { limit: number }) => `The session has ${p.limit} tabs open, which is the most: close one and try again`,
  'browser.popupFull': (p: { limit: number }) => `The page opened one more tab, and it was closed: the session has ${p.limit} tabs open, which is the most. Close one you do not need and press again`,
  'browser.notOpened': (p: { file: string }) => `${p.file} did not open in the browser. Try once more`,
  'browser.tabNotOpened': () => 'The tab did not open. Try once more',
  'browser.notMoved': () => 'The tab did not open in the app and stays on the machine of the session. Try once more',
  'browser.inApp': (p: { name: string }) => `The tab ${p.name} is open in the desktop app, on the computer where the app runs. Elsewhere only the person of that app sees it, and the app has to be up to date`,
  'browser.badAddress': (p: { address: string }) => `${p.address} is no address a tab can open: write an http or https one, such as localhost:3000`,
  'browser.addressClosed': (p: { address: string }) => `${p.address} is closed to this browser: it is an address of Even Keel itself, a cloud's metadata or a file`,
  'browser.addressFailed': (p: { address: string }) => `${p.address} did not open. Check the address and that the site runs, then reload the page`,
  'secrets.unknown': (p: { name: string }) => `secrets: ${p.name} is not a credential the page sets`,
  'secrets.empty': (p: { name: string }) => `secrets: the value of ${p.name} is empty; removing a variable is its own action`,
  'secrets.outer': (p: { name: string }) => `secrets: ${p.name} comes from the service's environment, not .env; change it there`,
  'secrets.tokenRequired': () => 'secrets: EVEN_KEEL_TOKEN stays while the service listens beyond loopback (EVEN_KEEL_HOST)',
  'secrets.settingsJson': () => 'secrets: the global settings.json is not a plain JSON object; Even Keel does not rewrite it',
  'askedSecret.requestGone': () => 'The session no longer waits for this secret: it was answered or its chat or task has ended.',
  'askedSecret.unknown': (p: { name: string }) => `The project has no secret ${p.name}: it was removed or its chat or task has ended.`,
  'tally.mode': (p: { value: string }) => `stats: "${p.value}" is not a place for the stats; it is off, local or server`,
  'tally.incomplete': (p: { names: string }) => `stats: your own Postgres needs ${p.names}`,
  'tally.port': (p: { value: string }) => `stats: the port ${p.value} is not a number from 1 to 65535`,
  'tally.unreachable': (p: { role: string; address: string }) => `stats: ${p.address} did not let ${p.role} in`,
  'builtin.noTask': (p: { task: string }) => `there is no task ${p.task}; the page may be out of date`,
  'builtin.conflict': (p: { task: string; field: BuiltinField; current: string | null }) =>
    p.field === 'description'
      ? `${p.task}: its description was changed meanwhile; look at it and change it again`
      : `${p.task}: its ${BUILTIN_FIELDS[p.field]} was changed meanwhile to ${p.current === null ? 'none' : `"${p.current}"`}; look at it and change it again`,
  'builtin.descriptionConflict': (p: { task: string; rev: number }) => `${p.task}: its description was changed meanwhile; open it again and redo the edit`,
  'builtin.patchMissing': (p: { task: string; count: number }) =>
    `${p.task}: the text to replace is ${p.count === 0 ? 'not in the description' : `in the description ${p.count} times`}; quote a passage found exactly once`,
  'builtin.selfLink': (p: { task: string }) => `${p.task} cannot be linked to itself`,
  'builtin.parentCycle': (p: { task: string; parent: string }) => `${p.parent} cannot be the parent of ${p.task}: it is a subtask of ${p.task} itself`,
  'builtin.selfParent': (p: { task: string }) => `${p.task} cannot be its own parent`,
  'builtin.linkExists': (p: { task: string; other: string }) => `${p.task} and ${p.other} are already linked so`,
  'builtin.blockLoop': (p: { task: string; other: string }) =>
    `${p.task} cannot block ${p.other}: ${p.other} already blocks it, directly or through other tasks, and the chain could not order them`,
  'builtin.blockerLater': (p: { task: string; other: string; milestone: string }) =>
    `${p.task} is in a later milestone (${p.milestone}) than ${p.other}: as its blocker it would stop the chain; move it to an earlier milestone first`,
  'builtin.removeBusy': (p: { task: string; why: 'current' | 'live' }) =>
    p.why === 'current'
      ? `${p.task} is the chain's current task; skip it or stop the chain before deleting it`
      : `${p.task} has a live session; stop it before deleting the task`,
  'builtin.noNote': (p: { task: string }) => `${p.task} has no such note of yours; only your own notes can be deleted, and the page may be out of date`,
  'builtin.fileTooLarge': (p: { name: string; limit: number }) => `${p.name} is larger than ${megabytes(p.limit)} MB, the attachment size limit: raise “Attachment size limit, MB” in Settings → Interface or attach a smaller file`,
  'builtin.noFile': (p: { task: string }) => `${p.task} has no such attachment; the page may be out of date`,
  'file.unreadable': (p: { name: string }) => `The browser cannot read ${p.name}: attach it again`,
  'file.overLimit': (p: { name: string; limit: number }) =>
    `${p.name} is too large for a message: the files of one message take up to ${sizeShown(p.limit, { kb: 'KB', mb: 'MB' })} together`,
  'file.gone': (p: { name: string }) => `The browser can no longer read ${p.name}: remove it from the message and attach it again`,
  'builtin.emptyName': () => 'the name is empty',
  'builtin.noMilestone': () => 'there is no such milestone; the page may be out of date',
  'builtin.noComponent': () => 'there is no such component; the page may be out of date',
  'builtin.componentTaken': (p: { name: string }) => `the project has a component "${p.name}" already; pick another name`,
  'builtin.componentBusy': (p: { component: string; task: string; why: 'current' | 'live' }) =>
    p.why === 'current'
      ? `${p.task} of the component ${p.component} is the chain's current task; skip it or stop the chain before deleting the component`
      : `${p.task} of the component ${p.component} has a live session; stop it before deleting the component`,
  'builtin.milestoneTaken': (p: { name: string }) => `the project has a milestone "${p.name}" already; pick another name`,
  'builtin.milestoneBusy': (p: { milestone: string; task: string; why: 'current' | 'live' }) =>
    p.why === 'current'
      ? `${p.task} of the milestone ${p.milestone} is the chain's current task; skip it or stop the chain before deleting the milestone`
      : `${p.task} of the milestone ${p.milestone} has a live session; stop it before deleting the milestone`,
  'builtin.milestoneClosedTasks': (p: { milestone: string; count: number }) =>
    `the milestone ${p.milestone} has ${p.count} closed ${p.count === 1 ? 'task' : 'tasks'} and cannot be deleted; set it to “Canceled” instead`,
  'builtin.noLabel': (p: { label: string }) => `there is no label "${p.label}"; the page may be out of date`,
  'builtin.labelTaken': (p: { name: string }) => `the project has a label "${p.name}" already; pick another name or merge the two`,
  'builtin.labelMeaning': (p: { label: string }) => `the label "${p.label}" is new: say when to put it`,
  'builtin.labelFixed': (p: { label: string }) => `"${p.label}" is Even Keel's own label: it is neither changed nor deleted`,
  'builtin.meaningLong': (p: { limit: number }) => `a label's meaning is one short phrase, at most ${p.limit} characters`,
  'builtin.labelRequired': (p: { label: string }) =>
    `the project's chain takes only tasks with the label "${p.label}": without it the chain would take every task; clear the rule “Required” in the chain rules or give it to another label first`,
  'builtin.milestoneRequired': (p: { milestone: string }) =>
    `the chain takes only tasks of the milestone ${p.milestone}; without it the chain would take every milestone: change “Only tasks in milestones” in the project's chain rules first`,
  'builtin.badStatus': (p: { status: string; statuses: string[] }) => `there is no status "${p.status}"; the statuses are ${p.statuses.join(', ')}`,
  'builtin.badPriority': (p: { priority: string }) => `there is no priority "${p.priority}"`,
  'builtin.noProject': (p: { project: string }) => `the project ${p.project} does not keep its tasks in Even Keel`,
  'builtin.off': () => 'Even Keel keeps no tasks of its own yet: its state database is not open',
  'builtin.exporting': () => 'The project\'s tasks are being copied to another tracker, and a change made now would be lost. Change it after the copy ends.',
  'storage.backupFailed': () => 'The automatic copy of the database failed; the older copies are kept. Check that the folder in Backups can be written and has free space. Even Keel tries again in an hour; the cause is in the log.',
  'storage.backupCheckFailed': () => 'The automatic copy of the database was written but did not open back whole, so it was removed and the older copies kept. Even Keel tries again in an hour; the cause is in the log.',
  'storage.backupRunning': () => 'A copy of the database is being made. Wait until it ends.',
  'export.otherTarget': () => 'Some tasks were already copied to another tracker project. Finish that copy with the same tracker, place and key.',
  'export.noTarget': () => 'Pick a profile of another tracker to copy the tasks into.',
  'export.noEditor': (p: { tracker: string }) => `Even Keel cannot create tasks in ${p.tracker}, so it cannot copy tasks there.`,
  // Its cause is where it stopped (`transfer.stop`) and its detail the reason (BTN-1455).
  'export.failed': (p: { tracker: string }) => `The copy to ${p.tracker} stopped. The project stays on Even Keel's own tracker; start the copy again to go on from where it stopped.`,
  'export.checkFailed': (p: { tracker: string }) =>
    `The tasks are copied to ${p.tracker}, but Even Keel could not read them back to check the copy. Press “Repeat” to check again.`,
  'switch.noCheck': () => 'The copy has not been checked yet, so the project cannot switch. Press “Repeat” to check it.',
  'switch.mismatch': () => 'The check of the copy did not match. Press “Repeat” to bring over what is missing, or “Switch without them” to switch as it is.',
  'switch.noCopy': (p: { key: string }) => `${p.key} can move to another tracker only after its tasks are copied there. Copy them first, or let the copy finish.`,
  'switch.notCopied': (p: { tasks: string[] }) => `These open tasks were not copied and would be lost: ${list(p.tasks)}. Copy the tasks again to bring them over, then switch.`,
  'switch.held': (p: { key: string }) => `${p.key} stays on its tracker while the chain works on it`,
  // The import into the built-in tracker (BTN-1405).
  'import.hadBuiltin': () =>
    'Even Keel still has this project\'s old tasks, but they were not copied to the tracker project it reads now. Point the project at the one they were copied to, then import.',
  // A project coming back whose old key was taken meanwhile (BTN-1294); the plan's window gives "Keep the key".
  'import.keyTaken': (p: { prefix: string; other: string; kept: string }) =>
    `The project would get its old key ${p.prefix} back, but the tasks of ${p.other} are named ${p.prefix}-… now. Give ${p.other} another key, or keep the key ${p.kept} for this project.`,
  'import.builtin': () => 'This project\'s tasks are already on Even Keel\'s own tracker: there is nothing to import.',
  'import.otherTracker': (p: { tracker: string }) => `Part of the tasks were already imported from another tracker. Finish that import before importing from ${p.tracker}.`,
  'import.none': (p: { tracker: string }) => `The import from ${p.tracker} is not built yet. It will come in a later version.`,
  'import.running': () => 'The import is still running. Wait until it ends.',
  // The plan's read after every retry of a transient refusal (BTN-1460); the last refusal is in the log only.
  'import.planBusy': (p: { tracker: string; tries: number }) =>
    `${p.tracker} was overloaded and refused the plan's read on all ${p.tries} tries. Nothing is written; press “Read again” in a couple of minutes.`,
  // A window closed while the plan was read stops the read (BTN-1453): another window waiting on it hears this.
  'import.planStopped': () => 'The plan\'s read stopped: its window was closed. Nothing is written; press “Read again” to read it anew.',
  'import.notFinished': () => 'The project can move to Even Keel\'s own tracker only after its import finished. Start the import, or let it finish.',
  // These three: the cause is where it stopped (`transfer.stop`), the detail the reason (BTN-1455).
  'import.failed': (p: { tracker: string }) => `The import from ${p.tracker} stopped. The project stays on ${p.tracker}; start the import again to go on from where it stopped.`,
  'import.checkFailed': (p: { tracker: string }) => `The tasks are imported from ${p.tracker}, but Even Keel could not read them again to check the import. Start the import again to check it.`,
  'import.passFailed': (p: { tracker: string }) => `The last pass over ${p.tracker} before the switch stopped. The project stays on ${p.tracker}; switch again to go on from where it stopped.`,
  'switch.chainRuns': () => 'its chain runs or waits: pause or stop it',
  'switch.current': (p: { task: string }) => `the chain holds ${p.task}: skip it or let it finish`,
  'switch.released': (p: { tasks: string[] }) =>
    `released tasks keep their sessions and worktrees while they are open: ${list(p.tasks)}; let each one's session finish it, or close it with another status`,
  'switch.reviews': (p: { tasks: string[] }) => `pull requests are open for ${list(p.tasks)}: merge or close them`,
  'switch.samePrefix': (p: { prefix: string }) =>
    `The new tracker's tasks would be named ${p.prefix}-…, as the project's are now: old and new tasks of one number would mix in the history and stats. Pick another key or tracker project for the copy.`,
  'switch.prefixTaken': (p: { prefix: string; other: string }) =>
    `The new tracker's tasks would be named ${p.prefix}-…, as the tasks of ${p.other} are. Pick another key or tracker project for the copy.`,
  'profiles.unknownKind': (p: { kind: string }) => `there is no tracker "${p.kind}"`,
  'profiles.unknown': () => 'there is no such profile; the page may be out of date',
  'profiles.oauthAddress': () => 'Open Even Keel over HTTPS, or on localhost on the service machine, then connect MCP again.',
  'profiles.oauthUnsupported': () => 'This tracker does not offer MCP OAuth in Even Keel.',
  'profiles.oauthFailed': () => 'MCP OAuth did not complete. Check the connection and the selected account and site, then try Connect MCP through OAuth again.',
  'profiles.oauthDenied': () => 'MCP access was not granted. Try Connect MCP through OAuth again and approve access.',
  'profiles.oauthExpired': () => 'This MCP connection attempt expired or its profile fields changed. Connect MCP through OAuth again.',
  'profiles.oauthReconnect': () => 'MCP access was revoked or expired. Edit the tracker profile and connect MCP through OAuth again.',
  'profiles.mcpOtherAccount': (p: { grant: string; tracker: string }) => `MCP access was granted to ${p.grant}, while the tracker works as ${p.tracker}: sessions will write as another person. If that is not on purpose, connect again signed in with the right account.`,
  'profiles.mcpOtherUnnamed': (p: { tracker: string }) => `MCP access was granted to another Atlassian account than the tracker's (${p.tracker}): sessions will write from it. If that is not on purpose, connect again with the right account.`,
  'profiles.incomplete': (p: { tracker: string }) => `Fill in every field of the ${p.tracker} profile above.`,
  'profiles.refused': (p: { tracker: string }) => `${p.tracker} refused the credentials`,
  'profiles.unreachable': (p: { tracker: string }) => `${p.tracker} did not answer`,
  'profiles.isGitlab': (p: { host: string }) => `${p.host} is GitLab: add a GitLab profile`,
  'profiles.hostLocked': (p: { profile: string; projects: string }) =>
    `The profile ${p.profile} is used by ${p.projects}; its address and workspace stay, only the credentials change`,
  'profiles.inUse': (p: { profile: string; projects: string }) => `The profile ${p.profile} is used by ${p.projects}; it cannot be removed`,
  'profiles.otherTracker': (p: { profile: string; project: string }) => `The profile ${p.profile} is of another tracker than ${p.project}'s`,
  'profiles.paused': (p: { profile: string; project: string }) =>
    `${p.project}: the chain waits: the tracker refused the credentials of the profile ${p.profile}; renew them in Settings → Trackers and CI`,
  'profiles.disabled': (p: { profile: string; id: string; project?: string }) =>
    `${p.project === undefined ? '' : `${p.project}: `}the tracker profile ${p.profile} is turned off; turn it on in Settings → Trackers and CI`,
  'profiles.chainsRunning': (p: { profile: string; chains: string; projects: string }) =>
    `The profile ${p.profile} cannot be turned off while a chain runs on it (${p.chains}): stop the chain first`,
  'chain.unread': (p: { project: string; tracker: string }) =>
    `chain: ${p.project} not started: its tasks have not been read from ${p.tracker} since it answered again; wait for the next read`,
  'config.repoEmpty': (p: { key: string }) => `config: repository path for ${p.key} is empty`,
  'config.slot': (p: { key: string }) => `config: ${p.key}.slot must be true, false or the number of slots`,
  'config.color': (p: { key: string }) => `config: ${p.key}.color must be a whole number from 1 to 8 or a color as #rrggbb`,
  'config.language': (p: { where: string; value: string; known: string[] }) =>
    `config: ${p.where}: there is no language ${p.value}, known: ${list(p.known)}`,
  'config.trackerName': (p: { where: string }) => `config: ${p.where} must be the name of a tracker adapter`,
  'config.brief': (p: { where: string }) => `config: ${p.where} must be true or false`,
  'config.briefValue': (p: { where: string }) => `config: ${p.where} must be true, false or null`,
  'config.trackerUnknown': (p: { where: string; name: string; known: string[] }) =>
    `config: ${p.where}: there is no tracker "${p.name}", known: ${list(p.known)}`,
  'config.trackerProject': (p: { where: string; example: string }) =>
    `config: ${p.where} must name the project in its tracker, like "${p.example}"`,
  'config.notObject': (p: { where: string }) => `config: ${p.where} must be an object`,
  'config.ruleKey': (p: { where: string; key: string }) => `config: ${p.where}.${p.key} is not a chain rule`,
  'config.ruleList': (p: { where: string; key: string }) => `config: ${p.where}.${p.key} must be a list of non-empty names`,
  'config.projectPrompt': (p: { where: string }) => `config: ${p.where} must be text`,
  'config.projectName': (p: { where: string }) => `config: ${p.where} must be text`,
  'config.provider': (p: { where: string; value: string; known: string[] }) => `config: ${p.where}: there is no provider ${p.value}, known: ${list(p.known)}`,
  'config.providerKey': (p: { where: string; key: string; known: string[] }) => `config: ${p.where}.${p.key} is not a provider, known: ${list(p.known)}`,
  'config.providerName': (p: { where: string }) => `config: ${p.where} must be text`,
  'config.profiles': () => 'config: profiles must be a list of launch profiles, each with its own id and a name',
  'config.profile': (p: { where: string; value: string }) => `config: ${p.where}: there is no launch profile with the id ${p.value}`,
  'config.noticeKind': (p: { where: string; key: string; known: string[] }) => `config: ${p.where}.${p.key} is no notice that can be turned off here, known: ${list(p.known)}`,
  'config.ruleFile': (p: { where: string; key: string }) =>
    `config: ${p.where}["${p.key}"] must be the switches of a rules file: { on, strict, shots, except } under the key user:style.md, or project:style.md in a project's own settings`,
  'config.execution': (p: { provider: string; value: string; known: string[] }) =>
    `config: execution.${p.provider}: there is no mode ${p.value}, known: ${list(p.known)}`,
  'config.cli': (p: { provider: string; value: string; known: string[] }) =>
    `config: cli.${p.provider}: there is no choice ${p.value}, known: ${list(p.known)}`,
  'config.executionCli': (p: { provider: string; mode: string }) =>
    `config: execution.${p.provider}: ${p.mode} runs only on the checked CLI, set cli.${p.provider} to checked`,
  'config.trackerLocked': (p: { key: string }) =>
    `config: the chain has started tasks of ${p.key}, so its tracker and profile stay; tasks of another tracker come in through a task feed`,
  'config.builtinLocked': (p: { key: string }) =>
    `config: ${p.key} has tasks in the built-in tracker, so it stays on it: move them with "Move to another tracker" of its Tracker settings`,
  'config.feeds': (p: { where: string }) => `config: ${p.where} must be a list of task feeds, each an object with its id, tracker and key`,
  'config.feedField': (p: { where: string; field: string }) => `config: ${p.where} needs its ${p.field}`,
  'config.feedRules': (p: { where: string; keys: string[] }) =>
    `config: ${p.where} must be an object of chain rules (${p.keys.join(', ')}), each a list of names; active and terminal may be null`,
  'config.statusMoves': (p: { where: string }) =>
    `config: ${p.where} must be an object of status names: start and review a name or null, done a name`,
  'config.milestoneOrder': (p: { where: string }) => `config: ${p.where} must be a list of milestone names`,
  'config.width': (p: { where: string }) => `config: ${p.where} must be a whole number of tasks, 1 or more`,
  'config.priority': (p: { where: string }) => `config: ${p.where} must be a whole number, 0 or more`,
  'config.widthOverMachines': (p: { max: number }) =>
    `"Project's tasks at once" can be up to ${p.max}, the project's machines: each task runs on a machine of its own. Connect another machine in the tab "Machines" for more`,
  'config.badge': (p: { where: string }) =>
    `config: ${p.where} must be null or { on, url, slug, fields }: on true or false, url an http(s) address, slug lower-case letters, digits and dashes, fields known badge fields`,
  'badge.url': () => 'The Worker address must start with https://, like https://even-keel-badge.example.workers.dev',
  'badge.slug': () => 'The name on the Worker may hold only lower-case Latin letters, digits and dashes, not at its ends',
  'badge.noSecret': () => 'The push secret is not set: enter the secret you gave the Worker when you deployed it',
  'badge.unreachable': () => 'The Worker did not answer: check its address and that it is deployed',
  'badge.refused': () => 'The Worker refused the push secret: enter the same secret as the Worker has',
  'badge.notWorker': () => 'Nothing at this address takes badge pushes: check that it is the address of your badge Worker',
  'badge.rejected': () => 'The Worker refused the badge as unreadable: deploy it again to take its latest version',
  'badge.pushStatus': (p: { status: number }) => `The Worker answered the push with error ${p.status}: try again later`,
  'badge.imageStatus': (p: { status: number }) => `The Worker took the push, but its picture answered with error ${p.status}: deploy the Worker again`,
  'badge.notSvg': () => 'The Worker took the push, but the address gives no badge picture: check that it is the address of your badge Worker',
  'badge.checked': () => 'The Worker took the push and draws the badge',
  'config.feedPrefix': (p: { project: string; prefix: string; other: string }) =>
    `config: a task feed of ${p.project} gives task ids ${p.prefix}-…, which ${p.other} gives too: give the feed another key`,
  'config.feedPlace': (p: { project: string; other: string }) =>
    `config: a task feed of ${p.project} reads the place in its tracker that ${p.other} reads, and a task would enter the chain twice`,
  'config.feedLocked': (p: { project: string; key: string }) =>
    `config: the chain has started tasks of the feed ${p.key} of ${p.project}, so it stays as it is; remove it and add another`,
  'config.commandKey': (p: { where: string; key: string; known: string[] }) =>
    `config: ${p.where}.${p.key} is not a kind of commands, known: ${list(p.known)}`,
  'config.commandList': (p: { where: string }) => `config: ${p.where} must be a list of commands`,
  'config.slotCleanup': (p: { where: string }) => `config: ${p.where} must be a list of .gitignore patterns without "!" — what to keep goes into slotCleanup.keep`,
  'config.browserSites': (p: { where: string; value: string }) => `config: ${p.where}: ${p.value} is not a site, write one such as docs.example.com or localhost:3000`,
  'config.browserRisky': () => 'config: browser.risky must be a list of words',
  'config.ciKey': (p: { where: string; key: string; known: string[] }) => `config: ${p.where}.${p.key} is not a CI setting, known: ${list(p.known)}`,
  'config.ciKinds': (p: { where: string; known: string[] }) => `config: ${p.where} must be a list of CIs, known: ${list(p.known)}`,
  'config.ciWait': (p: { where: string }) => `config: ${p.where} must be a whole number of minutes, 0 or more, or null`,
  'config.minutes': (p: { where: string; from: number; value: string }) => `config: ${p.where} must be a whole number of minutes from ${p.from}, got ${p.value}`,
  'config.remoteProfiles': (p: { where: string; known: string[] }) =>
    `config: ${p.where} must map a remote's kind (${list(p.known)}) to a profile's id`,
  'config.standards': (p: { where: string }) =>
    `config: ${p.where} must be a list of { doc, files, except, shots }: a file path inside the repository, at least one mask, one entry per document`,
  'config.unknownProject': (p: { key: string }) => `config: there is no project ${p.key}`,
  'config.unknownFeed': () => 'config: the project has no such task feed',
  'config.writeFailed': (p: { file: string }) => `config: could not write ${p.file}`,
  'config.statusBoth': (p: { project: string; status: string }) => `config: ${p.project}: status "${p.status}" is both active and terminal`,
  'config.labelBoth': (p: { project: string; label: string }) => `config: ${p.project}: label "${p.label}" is both required and excluded`,
  'config.milestoneBoth': (p: { project: string; milestone: string }) => `config: ${p.project}: milestone "${p.milestone}" is both required and excluded`,
  'config.trackerProjectShared': (p: { project: string; other: string; trackerProject: string }) =>
    `config: ${p.project} and ${p.other} read the tracker project ${p.trackerProject}, and a task may enter both chains: split them by milestone (chain.requiredMilestones and chain.excludedMilestones)`,
  'config.keyElsewhere': (p: { key: string; project: string; other: string; trackerProject: string }) =>
    `config: ${p.project} and ${p.other} have the key ${p.key} on different repositories (${p.project} on ${p.trackerProject}), and the task ids of both would be the same: give one of them another key`,
  'protection.fileConflict': () => 'Protection cannot write its rules: another file occupies their location. Rename that file, then retry the session',
  'config.protection': (p: { where: string }) => `Protection (${p.where}) must contain valid disabled groups and native deny rules`,
  'config.hiddenSkills': () => 'config: hiddenSkills must be a list of skill names',
  'config.cacheTtl': (p: { value: string }) => `config: cacheTtl ${p.value} must be "5m" or "1h", or left out`,
  'config.parallel': (p: { value: string }) => `config: parallel must be a positive integer, got ${p.value}`,
  'config.keepWarm': (p: { value: string; max: string }) => `config: keepWarm must be a whole number of hours from 0 to ${p.max}, got ${p.value}`,
  'config.chatSessions': (p: { value: string }) => `config: chatSessions must be a whole number of sessions from 1, got ${p.value}`,
  'config.attachmentLimit': (p: { value: string; max: string }) => `config: attachmentLimit must be a whole number of megabytes from 1 to ${p.max}, got ${p.value}`,
  'config.backupDir': (p: { value: string }) => `config: backup.dir must be an absolute folder path or empty, got ${p.value}`,
  'config.machinesAddress': (p: { value: string }) => `config: machinesAddress must be a host name or an IP address, a port after a colon if needed, or empty, got ${p.value}`,
  'config.dictationWords': (p: { max: string; length: string }) => `config: dictation.words takes at most ${p.max} words of at most ${p.length} characters each`,
  'config.dictationFixes': () => 'Every replacement of dictation needs both sides, and what is heard is named once',
  'config.memoryMirror': (p: { value: string }) => `config: memoryMirror must be an address git can push to, with no spaces and no leading dash, or empty, got ${p.value}`,
  'config.notifications': (p: { field: string }) => `config: notifications.${p.field} is not valid: fix it on the Notifications page of the settings or remove the key`,
  'config.memoryMirrorPassword': () => 'config: memoryMirror holds a password: give the address without it and let git sign in by an SSH key or its credential helper',
  'memory.mirrorPrivate': (p: { address: string }) => `The project memory is copied to ${p.address}. Even Keel cannot tell whether that repository is private: make sure nobody else can read it, since the memory may hold personal notes and details of your projects.`,
  'memory.configConflict': (p: { file: string; machine: string }) =>
    `${p.file} of the global configuration was changed on two machines, met on ${p.machine}. Every machine uses one version now: keep it or take the other one.`,
  'memory.configConflictAnywhere': (p: { file: string }) =>
    `${p.file} of the global configuration was changed on two machines. Every machine uses one version now: keep it or take the other one.`,
  'config.conflictGone': (p: { file: string }) => `${p.file} is no longer in conflict: it was settled or saved since.`,
  'memory.mirrorBehind': (p: { address: string; projects: string }) =>
    `The memory mirror ${p.address} no longer gets the memory of ${p.projects}: its branch has commits this hub lacks. Merge or delete that branch there, or set another mirror.`,
  'config.backupDirFile': (p: { value: string }) => `config: backup.dir ${p.value} is a file, not a folder`,
  'config.backupKeep': (p: { value: string; max: string }) => `config: backup.keep must be a whole number of copies from 1 to ${p.max}, got ${p.value}`,
  'config.mergeInto': (p: { project: string; into: string }) =>
    `config: ${p.project}.mergeInto names ${p.into}, which is not another project or merges into one itself`,
  'config.mergeIntoValue': (p: { where: string }) => `config: ${p.where} must be a project key or null`,
  'config.intakeLabel': (p: { where: string }) => `config: ${p.where} must be the name of a GitHub label or null`,
  'config.mergeIntoForeign': (p: { project: string; into: string }) =>
    `config: ${p.project}.mergeInto names ${p.into}, a checkout of another repository: they share no remote, and neither is a clone of the other`,
  'config.allowedHosts': () => 'config: allowedHosts must be a list of host names',
  'config.setupPassed': (p: { known: string[] }) => `config: setupPassed must be a list of the setup's steps, known: ${list(p.known)}`,
  'config.updatesKey': (p: { key: string; known: string[] }) => `config: updates.${p.key} is not an update setting, known: ${list(p.known)}`,
  'config.updatesDismissed': (p: { value: string }) => `config: updates.dismissed must be a version such as 0.2.0, or null, got ${p.value}`,
  'updates.running': () => 'updates: an update is already under way',
  'updates.none': () => 'updates: there is no newer release to update to',
  'updates.noPrevious': () => 'updates: there is no previous version to go back to',
  'updates.blocked': (p: { reason: UpdateBlock | 'storage' }) => `updates: ${UPDATE_BLOCKS[p.reason]}`,
  'config.token': (p: { host: string }) =>
    `config: host ${p.host} is reachable from the network, so the page needs a token: set EVEN_KEEL_TOKEN in .env (16+ characters) and restart, or set host to 127.0.0.1`,
  'config.tokenShape': () => 'config: EVEN_KEEL_TOKEN must be 16+ characters of A-Z a-z 0-9 . _ ~ + / = -',
  'auth.wrongKey': () => 'sign-in: that is not the owner key',
  'auth.keySlowDown': (p: { minutes: number }) => `sign-in: too many wrong owner keys; try the key again in ${p.minutes} min, a passkey works now`,
  'auth.noKey': () => 'sign-in: the owner key is not set on the hub; set EVEN_KEEL_TOKEN in its .env',
  'auth.passkeyRefused': () => 'sign-in: the passkey was not accepted; try again or sign in with the owner key',
  'auth.passkeySlowDown': () => 'sign-in: too many passkey sign-ins at once; wait a minute and try again, or sign in with the owner key',
  'auth.passkeyUnknown': () => 'sign-in: this passkey is not one of this page; sign in with the owner key and add it again',
  'auth.passkeyByName': () => 'sign-in: passkeys work by a name, not an IP address; open the page by localhost or an HTTPS name',
  'auth.signInFirst': () => 'sign-in: sign in on this device first',
  'auth.ownerOnly': () => 'rights: only an owner of the hub may do this; ask one of them',
  'auth.notAllowed': () => "rights: your role in the project does not allow this; ask the project's lead or an owner of the hub",
  'auth.lastOwner': () => 'rights: this is the only owner of the hub; make another person an owner first',
  'auth.deviceUnknown': () => 'sign-in: that device is signed out already',
  'auth.inviteGone': () => 'sign-in: this invitation is no longer waiting: it expired, was cancelled or decided on another device',
  'auth.invitesFull': (p: { count: number }) => `sign-in: ${p.count} invitations wait already; cancel one or let it expire first`,
  'auth.inviteSlowDown': () => 'sign-in: too many tries from this address; wait a minute and open the link again',
  'auth.inviteNoAnswer': () => 'sign-in: the hub does not answer; check the connection and try again, the invitation keeps waiting',
  'auth.inviteOriginBad': () => 'sign-in: that is not a page address; type it as https://name:port',
  'auth.inviteOriginLocal': () => 'sign-in: another device cannot open localhost; type the name the page opens by from outside',
  'auth.signInKeepsKey': () => 'sign-in: it stays on while the owner key is set; remove the key first',
  'config.contextPercents': () => 'config: context.warn and context.danger must be percents with 0 < warn < danger <= 100',
  'config.compareKey': (p: { key: string }) => `config: stats.compare.${p.key} is not a comparison setting`,
  'config.compareValue': (p: { key: string; limit: number; value: string }) =>
    `config: stats.compare.${p.key} must be an integer in 1..${p.limit}, got ${p.value}`,
  'config.statsMove': (p: { from: string }) => `config: stats.moves needs a non-empty old and new folder, got "${p.from}"`,
  'config.otherBelow': (p: { value: string }) => `config: stats.otherBelow must be a number of dollars from 0, got ${p.value}`,
  'config.checkpointTokens': (p: { from: number; value: string }) =>
    `config: stats.checkpointTokens must be an integer number of tokens from ${p.from}, or null, got ${p.value}`,
  'config.checkpointShare': (p: { where: string; value: string }) => `config: ${p.where} must be a whole percent of the context window, 1 to 100, got ${p.value}`,
  'config.checkpointShareKey': (p: { where: string; key: string; known: string[] }) =>
    `config: ${p.where}.${p.key} is not a checkpoint share, known: ${list(p.known)}`,
  'config.checkpointShareOrder': (p: { where: string; first: number; late: number; hard: number }) =>
    `config: ${p.where} must go first < late < hard, got ${p.first}, ${p.late}, ${p.hard}`,
  'config.leakNorm': (p: { where: string; value: string; min: number; max: number }) => `config: ${p.where} must be a number from ${p.min} to ${p.max}, got ${p.value}`,
  'config.leakNormKey': (p: { where: string; key: string; known: string[] }) => `config: ${p.where}.${p.key} is not a norm of the Leaks page, known: ${list(p.known)}`,
  'leaks.notOff': (p: { name: string }) => `leaks: the MCP server ${p.name} comes from no package of the project, or from the tracker's: postpone or keep it instead`,
  'leaks.badItem': () => 'leaks: each item needs kind mcp or skill, a name and an action off, postpone or keep',
  'leaks.badFile': () => 'leaks: the query names no file of a finding',
  // A file inside the window of a finding (BTN-2523).
  'leaks.fileSilent': (p: { machine: string }) => `The machine ${p.machine} did not answer. Check that Even Keel is running there and try again`,
  // One finding of the Leaks page Tally did not count (BTN-2037); the others show.
  'leaks.unread': (p: { timeout?: boolean }) => p.timeout ? 'Tally did not count this in time. Pick a shorter period' : 'Tally could not count this',
  // The detail of both is git's answer; the second also carries the command of it that allows the folder.
  'wizard.notRepo': (p: { path: string }) => `${p.path} is not a git repository. Pick another folder, or choose "Without git" above`,
  'wizard.untrustedRepo': (p: { path: string; command: string }) => `git does not trust the owner of ${p.path}. To allow the folder, run this command as the user Even Keel runs as`,
  'wizard.repoTaken': (p: { project: string }) => `this repository is already the project ${p.project}`,
  'wizard.folderTaken': (p: { project: string }) => `this folder is already the project ${p.project}`,
  'wizard.keyTaken': (p: { key: string; project: string }) =>
    `the key ${p.key} is already the project ${p.project} on another repository, and the task ids of both would be the same: pick another one`,
  'wizard.noCommits': () => 'the repository has no commits yet, so its branch is not born: make the first commit',
  'wizard.noFolder': (p: { path: string }) => `${p.path} is not a folder`,
  'wizard.relativePath': (p: { path: string }) => `${p.path} is not a full path: give the folder from its root, or from ~`,
  'wizard.folderName': (p: { value: string }) => `"${p.value}" is not a folder name: one name, without slashes or the characters < > : " | ? *`,
  'wizard.folderNameSlash': (p: { value: string }) => `"${p.value}" is not a folder name: one name, without a slash`,
  'wizard.reservedName': (p: { value: string }) => `Windows keeps the name "${p.value}" for a device: pick another one`,
  'wizard.nameEnd': (p: { value: string }) => `a folder name on Windows does not end with a dot or a space: "${p.value}"`,
  'wizard.notTarget': (p: { example: string }) =>
    `this looks like neither a folder nor a repository address: type a full path such as ${p.example}, an address such as https://github.com/me/app.git or git@github.com:me/app.git, or a name such as my-app`,
  'wizard.fullPath': (p: { path: string; example: string }) => `${p.path} is not a full path: give the folder from its root, such as ${p.example}`,
  'wizard.rootFolder': (p: { path: string }) => `${p.path} is a whole disk or the home folder: pick a folder inside it`,
  'wizard.insideRepo': (p: { path: string; root: string }) => `${p.path} lies inside the repository ${p.root}: a project takes the repository's top`,
  'wizard.folderFilled': (p: { path: string }) => `${p.path} is not empty: a clone needs an empty folder or one that is not there yet`,
  'wizard.folderIsFile': (p: { path: string }) => `${p.path} is a file, not a folder`,
  'wizard.alreadyRepo': (p: { path: string }) => `${p.path} is a git repository already`,
  'wizard.keyShape': (p: { value: string }) => `the key is a capital Latin letter, then up to 4 capitals, digits or _, not "${p.value}"`,
  'wizard.branchName': (p: { value: string }) => `"${p.value}" is not a branch name`,
  'wizard.trackerPlace': (p: { example: string }) => `name the project in the tracker like ${p.example}`,
  'wizard.trackerShared': (p: { project: string }) =>
    `${p.project} already takes this tracker project's tasks, and each would enter both chains: name this project's milestones in "Only tasks in milestones" below and ${p.project} gives them up. Or pick another tracker project`,
  'wizard.entryFailed': () => 'the project cannot be added with these values',
  'wizard.trackerOff': (p: { tracker: string; variables: string[] }) =>
    `no ${p.tracker} profile with ${list(p.variables)}: add one with "Add profile" in the Profile list`,
  'wizard.trackerFailed': (p: { tracker: string }) => `${p.tracker} did not give the project's tasks`,
  'project.removeBlocked': (p: { project: string }) => `${p.project} is not removed, it is still in use`,
  'project.removeChain': () => 'its chain runs or waits in the queue; stop it first',
  'project.removeSessions': (p: { sessions: string[] }) => `live sessions: ${list(p.sessions)}`,
  'project.removePlaces': (p: { tasks: string[] }) => `the chain holds the worktree or slot of ${list(p.tasks)}`,
  'project.removeLeftovers': (p: { tasks: string[] }) => `the cleanup after Done left the place of ${list(p.tasks)}`,
  // Turning git on for a project (BTN-884, `src/projects/git-mode.ts`); it is never turned off (BTN-1063).
  'project.gitBusy': (p: { project: string }) => `git of ${p.project} is not turned on now: wait until the task ends, or stop the chain`,
  'project.gitTaskInHand': (p: { task: string }) => `the chain works on ${p.task}`,
  'project.gitStaysOn': () => 'git of a project is no longer turned off: reload the page, it no longer offers that',
  // `files` are `git status --porcelain` lines: the "Turn on git" dialog lists them itself (BTN-1054).
  'project.gitDirty': (p: { project: string; files: string[] }) =>
    `the folder of ${p.project} has ${p.files.length} uncommitted changes made while git was off: tick “Commit them in one commit” in “Turn on git”, or commit them yourself`,
  // The event log's entries (BTN-350, `src/event-log/`). The task or project they are about is not in the text: the log
  // shows it in a column of its own, a toast before the text (`subjectOf`, BTN-852).
  'eventLog.limit': (_: { project: string }) => 'the chain stopped on the usage limit',
  'eventLog.limitHeld': (p: SessionAbout) => `${SESSIONS_ABOUT[p.own ?? 'task']} stopped on the usage limit`,
  'eventLog.creditHeld': (p: SessionAbout) => `${SESSIONS_ABOUT[p.own ?? 'task']} stopped: the API key ran out of credit`,
  'eventLog.limitStopped': (p: SessionAbout) => `Even Keel stopped ${SESSIONS_ABOUT[p.own ?? 'task']}: the subscription limit is used up`,
  'eventLog.red': (p: { project: string; commit: string; cis: CiKind[] }) =>
    `main is red at ${p.commit}${p.cis.length > 0 ? ` (${list(p.cis.map((ci) => FORGES[ci]))})` : ''}`,
  'eventLog.ciRed': (p: { project: string; commit: string; cis: CiKind[] }) =>
    `${list(p.cis.map((ci) => FORGES[ci]))} is red at ${p.commit}, the chain goes on`,
  'eventLog.ciRerun': (p: { project: string; commit: string; cis: CiKind[] }) =>
    `main is red at ${p.commit} (${list(p.cis.map((ci) => FORGES[ci]))}); its failed jobs are rerun once before a fix`,
  'eventLog.ciRerunGreen': (p: { project: string; commit: string }) => `main is green at ${p.commit} on a rerun of its failed jobs: nothing to fix`,
  'eventLog.ciRerunRed': (p: { project: string; commit: string }) => `main is red again at ${p.commit} on a rerun of its failed jobs`,
  'eventLog.ciRerunFailed': (p: { project: string; commit: string }) => `the failed jobs of ${p.commit} were not rerun; a fix follows at once`,
  'eventLog.ciRunnerRerunFailed': (p: { project: string; commit: string }) => `no runner took ${p.commit}, and its jobs were not rerun; rerun it by hand`,
  'eventLog.ask': (_: { task: string }) => 'asks a question',
  /**
   * A task's session ended its turn and waits (BTN-2137): `session` and `at` tell the stop, `text` is how its last
   * message begins; `failed` — it stopped on an error, `text` that error (BTN-2731).
   */
  'eventLog.waits': (p: { task: string; session: string; at: string; text: string; failed?: boolean }) => {
    const what = p.failed === true ? 'stopped on an error' : 'stopped and waits for you'
    return p.text === '' ? what : `${what}: “${p.text}”`
  },
  /** Unattended mode skipped the task, its session waiting (BTN-2139); `at` — the stop it rests at, absent with the session ended or not read. */
  'eventLog.skipped': (p: { task: string; session: string; at?: string; text: string; failed?: boolean }) => {
    const what = `was skipped in unattended mode: its session ${p.failed === true ? 'stopped on an error' : 'waits for you'}`
    return p.text === '' ? what : `${what}: “${p.text}”`
  },
  'eventLog.chatAsk': (p: { project: string; chat: string; name?: string }) => (p.name === undefined ? 'a chat asks a question' : `the chat “${p.name}” asks a question`),
  /** A task session's push names its `task`; a project chat's its `project`, `chat` and the chat's `name` if it has one. */
  'eventLog.push': (p: { task?: string; project?: string; chat?: string; name?: string; text: string }) =>
    p.chat === undefined ? `asks for attention: “${p.text}”` : `${p.name === undefined ? 'a chat' : `the chat “${p.name}”`} asks for attention: “${p.text}”`,
  /** A session waits for a secret (BTN-2075): only its name; a task's names `task`, a chat's `project`, `chat` and `chatName`. */
  'eventLog.secret': (p: { task?: string; project?: string; chat?: string; chatName?: string; secret: string }) =>
    p.chat === undefined ? `waits for the secret ${p.secret}` : `${p.chatName === undefined ? 'a chat' : `the chat “${p.chatName}”`} waits for the secret ${p.secret}`,
  /** A session's browser waits for a person's yes (BTN-2209): `id` is the card's, `label` the button's words; who asks as in `eventLog.secret`. */
  'eventLog.consent': (p: { task?: string; project?: string; chat?: string; chatName?: string; id: string } & ConsentAct) =>
    `${p.chat === undefined ? '' : p.chatName === undefined ? 'a chat ' : `the chat “${p.chatName}” `}waits for your yes: ${consentAct(p)}`,
  'eventLog.consentAnswered': (p: { task?: string; project?: string; chat?: string; chatName?: string; answer: ConsentTold } & ConsentAct) =>
    `${p.chat === undefined ? '' : p.chatName === undefined ? 'a chat ' : `the chat “${p.chatName}” `}${p.answer === 'deny' ? 'may not' : 'may'} ${consentAct(p)}${p.answer === 'project' && p.kind !== 'secret' ? ', and so may the whole project from now on' : p.answer === 'own' ? `, and the project's sessions do everything on ${p.site} without asking from now on` : p.answer === 'off' ? ': the settings no longer ask' : ''}`,
  'eventLog.conflict': (p: { project: string; into: string }) => `the carry into ${p.into} hit a conflict`,
  'eventLog.uncommitted': (p: { task: string; path: string }) => `the work is done but not committed, in ${p.path}`,
  'eventLog.unmerged': (p: { task: string; path: string }) => `the work is committed but not merged, in ${p.path}`,
  'eventLog.chainStarted': (_: { project: string }) => 'the chain started',
  'eventLog.chainStopped': (_: { project: string }) => 'the chain stopped',
  'eventLog.chainPaused': (_: { project: string }) => 'the chain paused',
  'eventLog.chainResumed': (_: { project: string }) => 'the chain goes on',
  'eventLog.chainHeld': (_: { project: string }) => 'the chain paused on an error',
  'eventLog.launch': (_: { task: string }) => 'a session started',
  'eventLog.continued': (p: { task: string; why?: ContinuedWhy }) => (p.why === undefined ? 'the session goes on' : CONTINUED[p.why]),
  'eventLog.handoff': (p: { task: string; why?: HandoffWhy }) => `a new session took over by a handoff${p.why === undefined ? '' : `, ${HANDOFFS[p.why]}`}`,
  'eventLog.reviewOpened': (_: { task: string }) => 'sent for review',
  'eventLog.stopped': (_: { task: string }) => 'the chain stopped its session',
  'eventLog.fixLaunch': (_: { project: string }) => 'started a session to fix main',
  'eventLog.carryLaunch': (_: { project: string }) => 'started a session to resolve a carry',
  'eventLog.fixStopped': (_: { project: string }) => 'the chain stopped the session fixing main',
  'eventLog.carryStopped': (_: { project: string }) => 'the chain stopped the session resolving a carry',
  'eventLog.settings': () => 'Even Keel’s settings changed',
  'eventLog.projectSettings': (_: { project: string }) => 'the settings changed',
  'eventLog.projectAdded': (_: { project: string }) => 'the project was added',
  'eventLog.projectRemoved': (_: { key: string }) => 'the project was removed',
  // `newKey`, not `key`: a `key` param is the subject of an entry about a removed project (`subjectOf`).
  'eventLog.exportStarted': (p: { project: string; tracker: string; place: string; newKey: string; total: number }) =>
    `the copy of ${p.total} ${p.total === 1 ? 'task' : 'tasks'} to ${p.tracker}${p.place === '' ? '' : ` (${p.place})`} started, under the key ${p.newKey}`,
  'eventLog.exportContinued': (p: { project: string; tracker: string; total: number }) =>
    `the copy to ${p.tracker} goes on, ${p.total} ${p.total === 1 ? 'task' : 'tasks'} in all`,
  'eventLog.exportFailed': (p: { project: string; tracker: string }) => `the copy to ${p.tracker} stopped.`,
  'eventLog.exportFinished': (p: { project: string; tracker: string; copied: number }) =>
    `the copy to ${p.tracker} is finished: ${p.copied} ${p.copied === 1 ? 'task' : 'tasks'} copied`,
  'eventLog.trackerSwitched': (p: { project: string; tracker: string; from: string; to: string }) =>
    `the project moved to ${p.tracker}: its tasks are read there now, the key ${p.from} is now ${p.to}`,
  // The switch with its report (BTN-1291); `trackerSwitched` stays for the entries written before it.
  'eventLog.transferMatched': (p: { project: string; tracker: string; from: string; to: string }) =>
    `the transfer to ${p.tracker} is finished and its check matched: the key ${p.from} is now ${p.to}`,
  'eventLog.transferMismatched': (p: { project: string; tracker: string; from: string; to: string }) =>
    `the transfer to ${p.tracker} is finished, but its check did not match: the project switched without what is missing; the key ${p.from} is now ${p.to}`,
  'eventLog.importStarted': (p: { project: string; tracker: string; total: number }) =>
    `the import of ${p.total} ${p.total === 1 ? 'task' : 'tasks'} from ${p.tracker} into Even Keel's own tracker started`,
  'eventLog.importContinued': (p: { project: string; tracker: string; total: number }) => `the import from ${p.tracker} goes on, ${p.total} ${p.total === 1 ? 'task' : 'tasks'} in all`,
  'eventLog.importFailed': (p: { project: string; tracker: string }) => `the import from ${p.tracker} stopped.`,
  'eventLog.importFinished': (p: { project: string; tracker: string; imported: number }) =>
    `the import from ${p.tracker} is finished: ${p.imported} ${p.imported === 1 ? 'task' : 'tasks'} imported`,
  'eventLog.importMatched': (p: { project: string; tracker: string }) => `the import from ${p.tracker} is finished and its check matched: the project reads its tasks from Even Keel's own tracker now`,
  'eventLog.importMismatched': (p: { project: string; tracker: string }) =>
    `the import from ${p.tracker} is finished, but its check did not match: the project switched to Even Keel's own tracker without what is missing`,
  // `from` and `to` are the machines' names (BTN-996).
  'eventLog.limitMoved': (p: { task: string; from: string; to: string }) =>
    `went to the machine ${p.to}: the limit on ${p.from} is spent, and “Go on where a limit is left” is on`,
  // `from` — the machine's name, `to` — the machines' and systems' names, `why` — the session's own words, `''` — none (BTN-2513).
  'eventLog.machineChanged': (p: { task: string; from: string; to: string; why: string }) =>
    `left the machine ${p.from} for ${p.to}, as its session asked${p.why === '' ? '' : `: ${p.why}`}`,
  // `projects` — of a server that does not answer, every project that has it; ids, which the page shows by their labels.
  'eventLog.packages': (p: { project: string; package?: string; problem: LoggedPackageProblem; detail: string; projects?: string[] }) =>
    `${p.package === undefined ? 'the package set' : `the package ${p.package}`} — ${PACKAGE_PROBLEMS[p.problem](p.detail)}${(p.projects?.length ?? 0) > 1 ? ` in ${p.projects!.join(', ')}` : ''}`,
  'eventLog.usageUnread': (p: { account: string; agent?: string; folder?: string }) => `The limits of the account ${p.account} can't be read, taken from the sessions`,
  'eventLog.usageOff': (p: { account: string; agent?: string; folder?: string }) => `The limits of the account ${p.account} are not read until a restart`,
  // `feed` — the key of the project's feed whose rules name the status (BTN-1771); none — the project's own rules.
  'eventLog.statusGone': (p: { project: string; tracker: string; status: string; feed?: string }) =>
    `${p.tracker} no longer has the status “${p.status}” the chain rules${p.feed === undefined ? '' : ` of the feed ${p.feed}`} name`,
}

/** The package problems the event log writes (`watchedOf`): those that pass by themselves and `unsupported` write none. */
export type LoggedPackageProblem = 'notInstalled' | 'installFailed' | 'lost' | 'noKey' | 'noResponse' | 'noTrackerMcp'

const PACKAGE_PROBLEMS: Record<LoggedPackageProblem, (detail: string) => string> = {
  notInstalled: () => 'not installed',
  installFailed: () => 'install failed',
  lost: (marketplace) => (marketplace === '' ? 'files gone on this host' : `files gone on this host, no marketplace ${marketplace}`),
  noKey: (keys) => `not set: ${keys}`,
  noResponse: (servers) => `${servers} does not answer`,
  noTrackerMcp: (server) => `no tracker MCP ${server}`,
}

const NPM_TROUBLE: Record<ReturnType<typeof npmTrouble>, (code: string) => string> = {
  offline: () => 'the npm registry is unreachable',
  notFound: () => 'no such package or version',
  other: (code) => `npm error ${code}`,
}

/** Whose session an entry is about: a task's, or with `own` the project's session fixing main or resolving a carry. */
export type SessionAbout = { task: string; own?: undefined } | { project: string; own: 'fix' | 'carry' }

const SESSIONS_ABOUT: Record<'task' | 'fix' | 'carry', string> = {
  task: 'its session',
  fix: 'the session fixing main',
  carry: 'the session resolving a carry',
}

/** What moved a session that goes on (`launchDraft`): the reason of its launch log entry, and for a resume its cause. */
export type ContinuedWhy = 'answer' | 'resume' | 'review' | 'landing' | 'limit' | 'credit' | 'mainFixed' | 'transient' | 'cutOff' | 'packages'
/** What made a new session in place of the previous one: the entry's cause, or a restart or a checkpoint without one. */
export type HandoffWhy = RelayCause | 'restart' | 'checkpoint'

const CONTINUED: Record<ContinuedWhy, string> = {
  answer: 'the session goes on after an answer',
  resume: 'the session was resumed',
  review: 'the session got the pull request feedback',
  landing: 'the session was told its merge did not land',
  limit: 'the session was resumed after the usage limit',
  credit: 'the session was resumed after the key ran out of credit',
  mainFixed: 'the session was resumed after main was fixed',
  transient: 'the session was resumed after a temporary model error',
  cutOff: 'the session was told to go on after a restart broke its turn off',
  packages: 'the session was reconnected with the project\'s current packages',
}

const HANDOFFS: Record<HandoffWhy, string> = {
  restart: 'started by hand',
  checkpoint: 'from a checkpoint',
  message: 'with your message',
  limit: 'after the usage limit',
  credit: 'after the key ran out of credit',
  mainFixed: 'after main was fixed',
  review: 'after the pull request feedback',
  landing: 'after a merge that did not land',
  transient: 'after a temporary model error',
  cutOff: 'after a restart broke a turn off',
  packages: 'reconnected with the current packages',
  returned: 'after the task came back',
  unblocked: 'after the blockers closed',
  unskipped: 'after Skip was undone',
  relaunch: 'after its launch was changed',
  recovered: 'once the account answered again',
}
