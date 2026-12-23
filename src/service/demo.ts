import { builtinControl, builtinPlaces } from '../builtin/control.js'
import { BuiltinStore } from '../builtin/store.js'
import { forgetProjectRows } from '../chain/store.js'
import { runSettings, type EvenKeelConfig } from '../config.js'
import { DEMO_ACCOUNT, DEMO_AGENT } from '../demo/model.js'
import { DemoService } from '../demo/service.js'
import { runGit } from '../git/run.js'
import { plainRun, type RunSettings } from '../sessions/launch.js'
import type { RunLevels } from '../sessions/runs.js'
import type { ServiceContext } from '../service.js'

type DemoContext = Pick<ServiceContext,
  | 'account'
  | 'archive'
  | 'chainControl'
  | 'configStore'
  | 'db'
  | 'dispatcher'
  | 'getState'
  | 'homes'
  | 'hub'
  | 'launches'
  | 'leakChoices'
  | 'siteOffers'
  | 'keptSecrets'
  | 'mergeMarks'
  | 'taskRuns'
  | 'promptLanguage'
  | 'refreshProject'
  | 'stateDir'
  | 'writes'
>

/** The demo project runs on the demo's agent and account, whatever the settings say: no config row names them. */
const DEMO_RUN: RunSettings = plainRun(DEMO_AGENT, DEMO_ACCOUNT)

interface RunContext {
  configStore: { readonly current: EvenKeelConfig }
  demo: { owns(project: string | undefined): boolean }
  /** On a machine elsewhere, its own two levels of the project (BTN-2106). */
  levelsOf?: (project: string | undefined) => RunLevels
}

/** The run settings of a project, the demo's own for the demo project (BTN-776). */
export function runOf(ctx: RunContext, project: string | undefined): RunSettings {
  return ctx.demo.owns(project) ? DEMO_RUN : runSettings(ctx.configStore.current, project, ctx.levelsOf?.(project))
}

/** `homes` — the account folders as soon as they are open, before the service's context has them (`assembleMachineHost`). */
export function wireDemo(ctx: DemoContext, homes: DemoContext['homes'] = ctx.homes): DemoService {
  const chainOn = (project: string) => ctx.dispatcher.state.active.some((chain) => chain.project === project) || ctx.dispatcher.state.queue.includes(project)
  const demo = new DemoService({
    stateDir: ctx.stateDir,
    git: runGit,
    config: () => ctx.configStore.current,
    language: () => ctx.configStore.current.language ?? ctx.promptLanguage(),
    addProject: (draft, own) => ctx.configStore.addProject(draft, own),
    removeProject: (project) => ctx.configStore.removeProject(project),
    builtin: builtinControl({ db: ctx.db, places: () => builtinPlaces(ctx.configStore.current), refresh: (project) => ctx.refreshProject(project) }),
    store: () => new BuiltinStore(ctx.db),
    startChain: (project) => ctx.chainControl.start(project),
    stopChain: (project) => ctx.chainControl.stop(project),
    chainOn,
    homes,
    refreshAccounts: () => ctx.account.refresh(),
    forgetRows: async (project) => {
      await ctx.writes.settled()
      await forgetProjectRows(ctx.db, project)
      for (const list of [ctx.launches, ctx.archive]) {
        for (let at = list.length - 1; at >= 0; at--) if (list[at]!.project === project) list.splice(at, 1)
      }
      ctx.mergeMarks.forget(project)
      ctx.taskRuns.forget(project)
      ctx.leakChoices.forget(project)
      ctx.siteOffers.forget(project)
      ctx.keptSecrets.forget(project)
    },
    changed: () => ctx.hub.broadcastSoon('state', ctx.getState),
  })
  // The end card shows once every task is closed and the chain let go: read as often as the event log reads the state.
  ctx.hub.watch('state', () => void demo.check().catch((error: unknown) => console.warn(`demo: ${error instanceof Error ? error.message : String(error)}`)), 2_000)
  return demo
}
