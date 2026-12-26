import type { TaskPlace } from '../git/types.js'
import type { Language } from '../language.js'
import { resetTimeOf } from '../limits/reset.js'
import { fail } from '../notice/notice.js'
import { WARM_CACHE_MS } from '../sessions/cache.js'
import { fill } from '../sessions/prompt.js'
import { messageNoteOf, type FeedLine, type MachineMark } from '../sessions/transcript.js'
import type { Wake } from '../sessions/wake.js'
import type { TaskBrief } from '../tracker/source.js'
import { isCarryName, isFixName } from './fix.js'
import { PROMPTS, type HandoffReason, type UnattendedGit } from './prompts.js'

export type { HandoffReason } from './prompts.js'

const HANDOFF_STEPS = 10
/** How much of the previous session's last message a handoff prompt carries. */
const HANDOFF_MESSAGE = 6000
const RESET_MARGIN_MS = 60_000
const STALE_RESET_PAUSE_MS = 10 * 60_000

export function resumePrompt(language: Language): string {
  return PROMPTS[language].resume
}

/**
 * `pullRequests` — PR mode: the session does not merge, it marks its turn's end for Even Keel to open a pull request.
 * `git: false` — a project without git (BTN-883): the folder and the answer's mark, nothing of git.
 * `slotClean` — the place is a slot: the patterns its cleanup after Done deletes (BTN-1315); `[]` — none.
 */
export function startPrompt(task: string, place: TaskPlace, language: Language, main = 'main', pullRequests = false, git = true, slotClean: readonly string[] = []): string {
  const text = PROMPTS[language]
  if (!git) return [fill`${task}`, '', text.plain.folder(place.path), text.plain.answer].join('\n') + '\n'
  const lines = [fill`${task}`, '', text.worktree(place.path)]
  if (slotClean.length > 0) lines.push(text.slotTemp(slotClean.map((pattern) => `\`${pattern}\``).join(', ')))
  if (place.branch !== null) lines.push(text.branch(place.branch))
  lines.push(pullRequests ? text.pullRequest(main) : text.cleanup(main))
  return lines.join('\n') + '\n'
}

/**
 * The prompt of the session that fixes a red main without a task: the report of what broke, then its place and rules;
 * `reran` — the failed jobs were already rerun once (BTN-846).
 */
export function fixPrompt(report: string, place: TaskPlace, language: Language, main = 'main', reran = false): string {
  const text = PROMPTS[language]
  const lines = [fill`${report.trim()}`, '', text.worktree(place.path)]
  if (place.branch !== null) lines.push(text.branch(place.branch))
  lines.push(text.fixRules(main, reran))
  return lines.join('\n') + '\n'
}

/** The prompt of the session that resolves a release project's carry (BTN-369): the report, then its place and rules. */
export function carryPrompt(report: string, place: TaskPlace, language: Language, main = 'main'): string {
  const text = PROMPTS[language]
  const lines = [fill`${report.trim()}`, '', text.worktree(place.path)]
  if (place.branch !== null) lines.push(text.branch(place.branch))
  lines.push(text.carryRules(main))
  return lines.join('\n') + '\n'
}

/** A handoff of the fix or carry session carries the report again: there is no task to read it from, so without it nothing starts. */
export function withReport(task: string, prompt: string, report: string | undefined): string {
  if (report === undefined || report.trim() === '') throw fail('chain.fixReportMissing', { task })
  return `${prompt}\n${report.trim()}\n`
}

export function mainFixedPrompt(red: string, fixed: string | null, language: Language, main = 'main'): string {
  return PROMPTS[language].mainFixed(red.slice(0, 7), fixed === null ? null : fixed.slice(0, 7), main)
}

/**
 * The task's title, description and attachments after the prompt, its parents before them as the frame (BTN-1398).
 * `tasks` — the session has the tasks server: a parent's attachments not given as files are read with its `task_read`.
 */
export function withBrief(prompt: string, brief: TaskBrief | undefined, language: Language, tasks = true): string {
  if (brief === undefined) return prompt
  const text = PROMPTS[language]
  const ancestors = brief.ancestors ?? []
  const lines = ancestors.length === 0 ? [''] : ['', text.frame]
  for (const ancestor of ancestors) {
    lines.push('', ...briefLines(ancestor, text.ancestor(ancestor.id, ancestor.title.trim()), text.ancestorFiles(ancestor.id), language))
    if (ancestor.attached === true) lines.push('', text.ancestorAttached(ancestor.id, tasks))
  }
  if (ancestors.length > 0) lines.push('')
  lines.push(...briefLines(brief, text.brief(brief.title.trim()), text.files, language))
  return prompt + lines.join('\n') + '\n'
}

function briefLines(brief: Omit<TaskBrief, 'ancestors'>, head: string, filesHead: string, language: Language): string[] {
  const lines = [...(brief.outsider === undefined ? [] : [PROMPTS[language].outsider(brief.outsider)]), head]
  const description = brief.description.trim()
  if (description !== '') lines.push('', description)
  const files = brief.files ?? []
  if (files.length > 0) lines.push('', filesHead, ...files.map((file) => fill`- ${file.name} — ${file.path}`))
  return lines
}

/** A prompt without a brief names how to read the task (BTN-1202): a weak agent may never open the skill that says it. */
export function withUnbriefed(prompt: string, task: string, tasks: boolean, language: Language): string {
  return `${prompt}\n${PROMPTS[language].unbriefed(task, tasks)}\n`
}

export interface TrackerPlace {
  title: string
  project: string
}

/** The project in the tracker (a GitHub repository, a Linear project) as the config names it: the session's working folder may have no remote that tells it. */
export function withTracker(prompt: string, tracker: TrackerPlace | null, language: Language): string {
  return tracker === null ? prompt : `${prompt}\n${PROMPTS[language].tracker(tracker.title, tracker.project)}\n`
}

/** The roles lines of the project's trackers (BTN-893); none read — the prompt goes as it is, since `fill` refuses an empty value. */
export function withVocabulary(prompt: string, lines: string[], language: Language): string {
  return lines.length === 0 ? prompt : `${prompt}\n${PROMPTS[language].vocabulary(lines)}\n`
}

/** The session's machine and the project's others, with the rule of `CHANGE MACHINE:` (BTN-2513); no other — nothing is said. */
export function withMachine(prompt: string, here: string, others: readonly string[], language: Language): string {
  return others.length === 0 ? prompt : `${prompt}\n${PROMPTS[language].machine(here, others)}\n`
}

/** A task with no estimate in a tracker that keeps them is told to set one first (BTN-2007). */
export function withEstimateAsk(prompt: string, task: string, language: Language): string {
  return `${prompt}\n${PROMPTS[language].noEstimate(task)}\n`
}

/** The project memory's tools and the index lines of its records (BTN-1029): in place of the agent's own `MEMORY.md`. */
export function withMemory(prompt: string, lines: string[], language: Language): string {
  const texts = PROMPTS[language]
  return `${prompt}\n${lines.length === 0 ? texts.memoryEmpty : texts.memory(lines)}\n`
}

/** The `prompt` settings of a new session: Even Keel's first, then the project's; an empty project one does not cancel Even Keel's. */
export function withPrompts(prompt: string, texts: { shared: string | null; project: string | null }, language: Language): string {
  const shared = texts.shared === null ? prompt : `${prompt}\n${PROMPTS[language].shared(texts.shared)}\n`
  return texts.project === null ? shared : `${shared}\n${PROMPTS[language].project(texts.project)}\n`
}

/** `git: null` — a project without git (BTN-961): the rules that park a task with no commit, branch or hook. */
export function withUnattended(prompt: string, on: boolean, language: Language, git: UnattendedGit | null): string {
  return on ? `${prompt}\n${unattendedRules(language, git)}\n` : prompt
}

const unattendedRules = (language: Language, git: UnattendedGit | null): string =>
  git === null ? PROMPTS[language].plain.unattended : PROMPTS[language].unattended(git)

/**
 * The unattended rules without their first line, which points at the rest of the prompt: for the refusal of `ask_user`,
 * whose session may have started before the mode was turned on and has no rules in its prompt (BTN-2403).
 */
export function unattendedSteps(language: Language, git: UnattendedGit | null): string {
  const text = unattendedRules(language, git)
  return text.slice(text.indexOf('\n') + 1)
}

/** Told to a chain session whose agent asks through the tasks server's `ask_user` (BTN-2179); a chat is never refused, so it gets `askUser` alone. */
export function withAskUser(prompt: string, on: boolean, language: Language): string {
  return on ? `${prompt}\n${PROMPTS[language].askUser} ${PROMPTS[language].askRefused}\n` : prompt
}

export type RelayAction = 'resume' | 'relay'
export type RelayStep = 'wait' | RelayAction

export interface HandoffSession {
  /** The dispatcher already stopped this retained session; recovery must not stop or write to it again. */
  stopped?: true
  sessionId: string
  agentId: string
  account: string
  cwd: string
  workdir: string
  branch: string | null
  transcript: string | null
  lastReplyAt: string | null
  recent: FeedLine[]
  lastMessage: string | null
  checkpoint: string | null
  /** The handoff note the session gave as a message (`TranscriptSummary.note`, BTN-2124); absent or `null` — none. */
  note?: string | null
  /** The pull request description the last response's `PULL REQUEST: <path>` line names (BTN-205); absent or `null` — none. */
  pullRequest?: string | null
  /** The reason the last response's `NO CHANGES: <why>` line gives (EKR-10); absent or `null` — no mark. */
  noChanges?: string | null
  /** The last response's `CHANGE MACHINE:` line (BTN-2513); absent — no mark, or a machine of an older version. */
  changeMachine?: MachineMark
  /** When a keep-warm ping last read the session's cache (BTN-437); absent or `null` — none did. */
  warmedAt?: string | null
  /** How long the cache stays warm after the last reply, by the session's agent (`Agent.warmMs`); absent — `WARM_CACHE_MS`. */
  warmMs?: number
  /**
   * The session waits with its last turn broken off (`SessionView.cutOff`, BTN-1966): the turn's last activity, which
   * names that turn (BTN-1970). Absent — no such turn.
   */
  cutOff?: string
  /** The turn the session is to start by itself (BTN-2462); absent — none ahead. */
  wake?: Wake
}

/** Whether the session's cache is still warm: within its window since its last answer or a later keep-warm ping. */
export function warmSince(session: HandoffSession, now: number): boolean {
  const moments = [session.lastReplyAt, session.warmedAt].filter((at) => at != null).map((at) => Date.parse(at))
  return moments.length > 0 && now - Math.max(...moments) < (session.warmMs ?? WARM_CACHE_MS)
}

export interface LimitedSession extends HandoffSession {
  /** `credit` — an API key out of money, not a usage limit. */
  limit: { at: string; text: string; credit?: true }
  /** An overload refusal: retry the same session rather than waiting for an account's allowance. */
  transient?: true
}

export interface LimitHold {
  at: string
  account: string | null
  resetsAt: string | null
  lastReplyAt: string | null
  then: RelayAction
  acted: RelayAction | null
  /** The key ran out of money: its handover is journaled with the cause `credit`. */
  credit?: true
  /** A temporary model error: the wait's resume is journaled with the cause `transient`. */
  transient?: true
  /** Paid-usage stops retain their context when the stopped session disappears from the monitor. */
  overage?: { session: LimitedSession; stopped: boolean }
}

export interface AccountNow {
  id: string | null
  ready: boolean
  label?: string
  provider?: string
}

export function holdOf(session: LimitedSession, account: string | null, fallbackReset: string | null): LimitHold {
  const resetsAt = resetTimeOf(session.limit.text, session.limit.at) ?? fallbackReset
  const hold: LimitHold = { at: session.limit.at, account, resetsAt: null, lastReplyAt: session.lastReplyAt, then: 'relay', acted: null, ...(session.limit.credit ? { credit: true as const } : {}) }
  return withReset(hold, resetsAt, session.warmMs)
}

export function withReset(hold: LimitHold, resetsAt: string | null, warmMs = WARM_CACHE_MS): LimitHold {
  const { account, lastReplyAt } = hold
  const release = releaseAt({ ...hold, resetsAt })
  const warmAtReset = account !== null && release !== null && lastReplyAt !== null && release - Date.parse(lastReplyAt) < warmMs
  return { ...hold, resetsAt, then: warmAtReset ? 'resume' : 'relay' }
}

/**
 * When the wait for a reset ends: a minute after the time the agent named, as Codex rounds it down to the minute
 * (EKR-34). A reset over a minute gone by at the refusal means the window did not open when named, and a retry
 * a minute on would only be refused again: the wait then lasts `STALE_RESET_PAUSE_MS` from the refusal.
 */
function releaseAt(hold: Pick<LimitHold, 'at' | 'resetsAt'>): number | null {
  if (hold.resetsAt === null) return null
  const release = Date.parse(hold.resetsAt) + RESET_MARGIN_MS
  const at = Date.parse(hold.at)
  return release > at ? release : at + STALE_RESET_PAUSE_MS
}

export function relayStep(hold: LimitHold, now: Date, account: AccountNow, warmMs = WARM_CACHE_MS): RelayStep {
  if (hold.acted !== null || !account.ready) return 'wait'
  const switched = hold.account !== null && account.id !== null && account.id !== hold.account
  const release = releaseAt(hold)
  const reset = release !== null && now.getTime() >= release
  if (!switched && !reset) return 'wait'
  const warm =
    !switched &&
    hold.account !== null &&
    account.id === hold.account &&
    hold.lastReplyAt !== null &&
    now.getTime() - Date.parse(hold.lastReplyAt) < warmMs
  return warm ? 'resume' : 'relay'
}


/** A session that failed before its first answer (BTN-650): a handover from it carries the steps of the one before. */
export interface FailedSession {
  sessionId: string
  transcript: string | null
  /** The last API error of its feed, `null` — none. */
  error: string | null
}

const isStep = (line: FeedLine) => line.kind === 'text' || line.kind === 'tool'

/** Whether the model answered the session at least once: a reply or a step, not only its prompt and an API error. */
export function answered(session: HandoffSession): boolean {
  return session.lastReplyAt !== null || session.recent.some(isStep)
}

export function failedOf(session: HandoffSession): FailedSession {
  const error = session.recent.findLast((line) => line.kind === 'error')?.text.trim() || null
  return { sessionId: session.sessionId, transcript: session.transcript, error }
}

/**
 * `failed` — the sessions after `session` that failed before their first answer, oldest first; `kept` — the text of the
 * note `session` gave as its message (BTN-2124) or kept with Even Keel (BTN-1046, `noteFrom`): it goes into the prompt whole, and after a checkpoint it
 * stands alone, otherwise the session's last steps follow it. Without one a note file the checkpoint names is pointed at.
 * `logbook` — the session to read and its machine, when the project brings the logbook package (BTN-1781): the prompt
 * names it for `session_find`/`session_read` instead of the transcripts' paths, which hold only on that machine.
 * `reran` — for a fix, as in `fixPrompt`.
 */
export function handoffPrompt(
  task: string,
  session: HandoffSession,
  reason: HandoffReason,
  language: Language,
  main = 'main',
  pullRequests = false,
  failed: FailedSession[] = [],
  git = true,
  kept: string | null = null,
  logbook: { sessionId: string; machine: string } | null = null,
  reran = false,
): string {
  const text = PROMPTS[language]
  const lines = [fill`${task}`, '', text.why[reason], git ? text.workdir(session.workdir) : text.plain.folder(session.workdir)]
  if (git && session.branch !== null) lines.push(text.branch(session.branch))
  lines.push(git ? endRules(task, language, main, pullRequests, reran) : text.plain.answer)
  if (logbook !== null) lines.push(text.logbook(logbook.sessionId, logbook.machine))
  else if (session.transcript !== null) lines.push(text.transcript(session.transcript))
  for (const empty of failed) lines.push(text.failed(empty.error, logbook === null ? empty.transcript : null))
  const note = kept === null ? noteOf(session) : null
  if (note !== null) lines.push(text.note(note))
  lines.push(git ? text.begin(main) : text.plain.begin)
  if (kept !== null) lines.push('', text.noteText, '', fill`${kept.trim()}`)
  if (note !== null || (kept !== null && session.checkpoint !== null)) return lines.join('\n') + '\n'
  const steps = session.recent.filter(isStep).slice(-HANDOFF_STEPS)
  if (steps.length > 0) lines.push('', text.recentSteps, ...steps.map((line) => fill`- ${line.text}`))
  const repeated = kept !== null && session.lastMessage !== null && messageNoteOf(session.lastMessage) === kept.trim()
  if (session.lastMessage !== null && !repeated) lines.push('', text.lastMessage, '', fill`${session.lastMessage.slice(0, HANDOFF_MESSAGE)}`)
  return lines.join('\n') + '\n'
}

/** How the work ends, by the session's name: a fix and a carry have no task and merge by themselves in PR mode too (BTN-2407). */
function endRules(task: string, language: Language, main: string, pullRequests: boolean, reran: boolean): string {
  const text = PROMPTS[language]
  if (isFixName(task)) return text.fixRules(main, reran)
  if (isCarryName(task)) return text.carryRules(main)
  return pullRequests ? text.pullRequest(main) : text.cleanup(main)
}

/**
 * The note file the prompt points the new session at, as an absolute path; null — none: no checkpoint, or the bare
 * line of a note kept with Even Keel.
 */
export function noteOf(session: HandoffSession): string | null {
  return session.checkpoint === null || session.checkpoint === '' ? null : notePath(session.workdir, session.checkpoint)
}

function notePath(workdir: string, note: string): string {
  if (/^([a-zA-Z]:)?[\\/]/.test(note)) return note
  return fill`${workdir.replace(/[\\/]+$/, '')}/${note.replace(/^\.[\\/]/, '')}`
}
