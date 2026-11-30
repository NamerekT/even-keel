import type { AccountView } from '../../../src/account/model.js'
import type { CliCopyView } from '../../../src/agent/cli-state.js'
import type { PassableStep } from '../../../src/setup.js'
import type { GitSetupView } from '../../../src/state.js'
import type { TallyMode } from '../../../src/stats/mode.js'

/** The first run's setup (BTN-310): one page, the step in its address so that the browser's Back goes a step back. */
export const SETUP = '/setup'

/**
 * The steps in order, Advanced's line (BTN-1885). Start picks the language and Quick or Advanced. Git goes before the
 * agent: nothing works without it (BTN-731). The stats go last of the settings: choosing them ends the first run
 * (`firstRun`), and the project wizard comes after them.
 */
export const SETUP_STEPS = ['start', 'git', 'agent', 'tracker', 'updates', 'stats'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

/** The steps Quick may leave to the person; it closes the rest itself. */
export const QUICK_STEPS = ['git', 'agent'] as const satisfies readonly SetupStep[]

export type SetupMode = 'quick' | 'advanced'

/** The step of the address; one it does not know is the first (the languages and phone access before BTN-1885 too). */
export function setupStep(search: URLSearchParams): SetupStep {
  return SETUP_STEPS.find((step) => step === search.get('step')) ?? SETUP_STEPS[0]
}

/** The Start step's pick kept in `setupPassed`; `null` — not gone past yet. */
export function setupMode(passed: readonly PassableStep[]): SetupMode | null {
  if (passed.includes('quick')) return 'quick'
  return passed.includes('advanced') ? 'advanced' : null
}

/** Quick's pick of the agent: the one agent ready to run (`agentReady`) when it has exactly one account. */
export interface AgentPick {
  provider: string
  key: string
  /** The CLI's own sign-in, not added yet (BTN-1939): Quick adds it (`account/global`) before it writes the pick. */
  adopt?: true
}

/**
 * Quick's own pick of the agent; `null` — none ready, several, or several accounts of one: the Agent step asks. With no
 * account of an agent that can run, the one CLI sign-in found (`cliSignIns`) is taken, unless several agents have one or
 * its plan is free (BTN-1939).
 */
export function quickAgent(providers: readonly string[], copies: Partial<Record<string, CliCopyView>> | undefined, pool: AccountPool): AgentPick | null {
  const ready = providers.flatMap((provider) => {
    const own = pool.accounts.filter((each) => each.agent === provider)
    return own.length > 0 && cliRunnable(provider, copies?.[provider], pool.missing) ? [own] : []
  })
  if (ready.length === 0) {
    const found = cliSignInsOf(providers, copies, pool)
    const only = found.length === 1 ? found[0]! : undefined
    return only !== undefined && !freePlan(only.status) ? { provider: only.agent, key: only.key, adopt: true } : null
  }
  const only = ready.length === 1 ? ready[0]! : []
  return only.length === 1 ? { provider: only[0]!.agent, key: only[0]!.key } : null
}

/** The CLI sign-ins found (`account/discoverAll`) of agents that can run; `[]` while not looked for yet. */
export function cliSignInsOf(providers: readonly string[], copies: Partial<Record<string, CliCopyView>> | undefined, pool: AccountPool): CliSignIn[] {
  return (pool.cliSignIns ?? []).filter((each) => providers.includes(each.agent) && cliRunnable(each.agent, copies?.[each.agent], pool.missing))
}

/** A sign-in on a free plan: Quick asks rather than run sessions on it (BTN-1939). */
export function freePlan(status: CliSignIn['status']): boolean {
  return [status.subscriptionType, status.chatgptPlan].some((plan) => plan?.toLowerCase() === 'free')
}

/**
 * Quick's answer to git: the `defaultGit` it writes, or `ask` — the Git step asks for the name and e-mail. Git found with
 * both is a Yes, git not found a No (it can be installed later); a git not read yet, or a Yes already given to a git
 * not found, is asked.
 */
export function quickGit(defaultGit: boolean | null, git: GitSetupView | undefined): boolean | 'ask' {
  if (defaultGit === false) return false
  if (git === undefined) return 'ask'
  if (git.version === null) return defaultGit === true ? 'ask' : false
  return gitReady(git) ? true : 'ask'
}

/** The steps Quick leaves to the person now, before its pick is kept. */
export function quickAsks(facts: SetupFacts): SetupStep[] {
  return QUICK_STEPS.filter((step) => (step === 'git' ? quickGit(facts.defaultGit, facts.git) === 'ask' : facts.agentPick === null))
}

/**
 * `setupPassed` once Quick is picked: the pick, the tracker, update and stats steps it closes, and Git and Agent unless
 * it leaves them to the person. Advanced's pick and the steps Quick closed before are dropped first.
 */
export function quickPassed(passed: readonly PassableStep[], asks: readonly SetupStep[]): PassableStep[] {
  const kept = passed.filter((step) => !(['advanced', 'quick', 'git', 'agent'] as readonly PassableStep[]).includes(step))
  const closed = QUICK_STEPS.filter((step) => !asks.includes(step))
  return [...new Set<PassableStep>([...kept, 'quick', 'tracker', 'updates', 'stats', ...closed])]
}

/** `setupPassed` once Advanced is picked: its line shows every step, those Quick closed with their answers. */
export function advancedPassed(passed: readonly PassableStep[]): PassableStep[] {
  return [...passed.filter((step) => step !== 'quick' && step !== 'advanced'), 'advanced']
}

/**
 * The line's steps (BTN-1885): Advanced's are all of them; Quick's are Start and the steps it leaves to the person —
 * those it left when picked, or those it would leave now while not picked yet or while shown on Start, whose "Next"
 * picks anew. `chosen` is the pick on Start, shown and not kept yet.
 */
export function setupSteps(facts: SetupFacts, chosen: SetupMode | null = null): readonly SetupStep[] {
  const kept = setupMode(facts.passed)
  const mode = chosen ?? kept ?? 'quick'
  if (mode === 'advanced') return SETUP_STEPS
  const left = kept === 'quick' && chosen === null ? QUICK_STEPS.filter((step) => !(facts.passed as readonly SetupStep[]).includes(step)) : quickAsks(facts)
  return ['start', ...left]
}

export const stepPath = (step: SetupStep): string => `${SETUP}?step=${step}`

/** The stats step's second part: the connection of the user's own Postgres. */
export const STATS_SERVER = `${stepPath('stats')}&db=server`

/**
 * The steps that can be left for later: the page says "Skip for now" on them. Git is one while it is not ready: git can
 * be installed later.
 */
export const OPTIONAL_STEPS: readonly SetupStep[] = ['git', 'tracker', 'stats']

/**
 * A profile's name beside its tracker's icon: one saved before BTN-1382, "Huly · example", is "example" there; a name of
 * its own, and every default name since, stays whole.
 */
export function profileShortName(name: string, tracker: string): string {
  if (!name.startsWith(tracker)) return name
  return /^ · (.+)$/.exec(name.slice(tracker.length))?.[1] ?? name
}

/** An account's name in the few words under a done step: an e-mail without its domain. */
export function accountShortName(name: string): string {
  const at = name.indexOf('@')
  return at > 0 ? name.slice(0, at) : name
}

/**
 * "Next" on the agent step (BTN-603): the chosen agent has something to run — its installed CLI or Even Keel's copy,
 * even one still downloading — and an account. Without copies in the state the accounts' `missing` tells the CLI.
 */
export function agentReady(provider: string, copy: CliCopyView | undefined, account: AccountPool, key: string): boolean {
  return cliRunnable(provider, copy, account.missing) && account.accounts.some((each) => each.key === key && each.agent === provider)
}

/** The agent has a CLI to run: its installed one, or Even Keel's copy downloaded or on its way. */
export function cliRunnable(provider: string, copy: CliCopyView | undefined, missing: readonly string[]): boolean {
  if (copy === undefined) return !missing.includes(provider)
  return copy.source !== 'system' ? copy.status === 'ready' || copy.status === 'downloading' : copy.system
}

type CliSignIn = NonNullable<AccountView['cliSignIns']>[number]

interface AccountPool {
  missing: readonly string[]
  accounts: readonly { key: string; agent: string }[]
  cliSignIns?: readonly CliSignIn[]
}

/** "Next" on the Git step: git starts from the service and has a name and an e-mail to commit with. */
export function gitReady(git: GitSetupView | undefined): boolean {
  return git !== undefined && git.version !== null && git.name !== null && git.email !== null
}

/**
 * The Git step's answer to "Use git?" as shown (BTN-886): the `defaultGit` setting once given, before that "Yes" where git
 * starts and nothing where it does not.
 */
export function gitChoice(defaultGit: boolean | null, git: GitSetupView | undefined): boolean | null {
  if (defaultGit !== null) return defaultGit
  return git !== undefined && git.version !== null ? true : null
}

/**
 * Whether going on from the Git step writes the "Yes" shown in advance (BTN-886): only "Next" keeps it. A pick has
 * already written its answer, and the page's settings may not show it yet: a first "No" must not turn into "Yes" (BTN-1034).
 */
export function gitYesToKeep(defaultGit: boolean | null, git: GitSetupView | undefined, picked: boolean): boolean {
  return !picked && defaultGit === null && gitChoice(null, git) === true
}

/** "Next" on the Git step: "No" goes on at once, "Yes" once git is ready (`gitReady`). */
export function gitStepReady(defaultGit: boolean | null, git: GitSetupView | undefined): boolean {
  const choice = gitChoice(defaultGit, git)
  return choice === false || (choice === true && gitReady(git))
}

/**
 * The git download page for the service's platform, shown under the install command or alone when the service found
 * no package manager (EKR-54). Even Keel itself installs no global CLI.
 */
export function gitDownload(platform: string): string {
  if (platform === 'win32') return 'https://git-scm.com/download/win'
  if (platform === 'darwin') return 'https://git-scm.com/download/mac'
  return 'https://git-scm.com/download/linux'
}

/** What tells whether each step of the setup has its answer (BTN-1023). */
export interface SetupFacts {
  defaultGit: boolean | null
  git: GitSetupView | undefined
  /** `agentReady` of the shared agent and its account. */
  agentReady: boolean
  /** `quickAgent`: the agent Quick would pick itself. */
  agentPick: AgentPick | null
  profiles: number
  tally: TallyMode | null
  /** `setupPassed`: the steps gone past with no setting of their own, and the Start step's pick. */
  passed: readonly PassableStep[]
}

/**
 * Whether a step has its answer, the one fact behind both the line's checks and where the setup stopped (BTN-1023): its
 * setting, or a skip kept in `setupPassed`. Start is answered by its pick; Git by No or by a Yes with git ready, never by
 * the Yes shown in advance; the agent only by an account it can run on; the update check, on by default, only once gone
 * past.
 */
export function stepAnswered(step: SetupStep, facts: SetupFacts): boolean {
  const passed = (facts.passed as readonly string[]).includes(step)
  if (step === 'start') return setupMode(facts.passed) !== null
  if (step === 'git') return passed || (facts.defaultGit !== null && gitStepReady(facts.defaultGit, facts.git))
  if (step === 'agent') return facts.agentReady
  if (step === 'tracker') return passed || facts.profiles > 0
  if (step === 'updates') return passed
  return passed || facts.tally !== null
}

/** Where the setup stopped: the first step of its line without an answer; `null` — every one has one, the project wizard is next. */
export function setupStop(facts: SetupFacts): SetupStep | null {
  return setupSteps(facts).find((step) => !stepAnswered(step, facts)) ?? null
}

/** The step before and after on a line; `null` — none, the first step or the last. */
export function stepBeside(step: SetupStep, by: -1 | 1, steps: readonly SetupStep[] = SETUP_STEPS): SetupStep | null {
  const at = steps.indexOf(step)
  return at < 0 ? null : (steps[at + by] ?? null)
}
