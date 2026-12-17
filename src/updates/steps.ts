import type { NpmPackage, StepFailure, UpdateMode, UpdateStep, UpdateTarget } from './model.js'

/** A step that failed with what its command printed. */
export class StepError extends Error {}

/** A rebuild's checkout moved off its branch or changed during the run: the step leaves it as it is. */
export class CheckoutMoved extends StepError {}

export interface StepPlan {
  mode: UpdateMode
  /** `null` — a rebuild whose `package-lock.json` did not change. */
  install: 'ci' | 'install' | null
  /** An installation from npm; none — a git checkout. */
  package?: NpmPackage
}

/**
 * The order of the steps, the one place it is kept: `rebuild.ps1` and the page's button both run it. New code never
 * goes under a running service (tsx may load a module later from the new sources) and npm installs only with it stopped
 * (on Windows the running service holds esbuild's binary: EPERM). A rebuild finds the code already moved by the push:
 * without new dependencies it builds first, so the service is down only for the restart. A machine following its hub
 * moves and builds its code with the service up too, as a rebuild finds it moved (BTN-1823): a build under a stopped
 * service outlasted the ~18 s a session's CLI waits for a bridged MCP server. A lock its checkout changed puts its build
 * after the stop and the install; the first `build` then does nothing, else the second. A package of npm comes built:
 * its install is the whole move.
 */
export function stepsOf(plan: StepPlan): UpdateStep[] {
  if (plan.mode === 'restart') return ['stop', 'start', 'answer']
  if (plan.package !== undefined) return ['stop', 'install', 'start', 'answer']
  if (plan.mode === 'rebuild') {
    return plan.install === null ? ['build', 'settle', 'stop', 'start', 'answer'] : ['settle', 'stop', 'install', 'build', 'start', 'answer']
  }
  if (plan.mode === 'follow') return ['fetch', 'checkout', 'build', 'stop', 'install', 'build', 'start', 'answer']
  return ['stop', ...(plan.mode === 'update' ? (['fetch'] as const) : []), 'checkout', 'install', 'build', 'start', 'answer']
}

/**
 * What undoes a failure at `failed`: before the checkout only the service is started again; from it on the commit that
 * ran before comes back with its dependencies and build, for a package its version. A rebuild restores that commit
 * when the new service fails to start or answer. A follow that has not stopped the service (`down`) only puts its code
 * back and builds it, the service still up. A restart moved no code: only a failed stop starts the service again.
 */
export function rollbackOf(mode: UpdateMode, failed: UpdateStep, npm = false, down = true): UpdateStep[] {
  if (mode === 'restart') return failed === 'stop' ? ['start', 'answer'] : []
  if (mode === 'rebuild' && failed !== 'start' && failed !== 'answer') return ['start']
  if (mode === 'follow' && !npm) {
    if (!down) return failed === 'fetch' ? [] : ['restore', 'build']
    return ['stop', 'restore', 'install', 'build', 'start', 'answer']
  }
  if (failed === 'stop' || failed === 'fetch' || failed === 'settle') return ['start', 'answer']
  return npm ? ['stop', 'restore', 'start', 'answer'] : ['stop', 'restore', 'install', 'build', 'start', 'answer']
}

export interface StepsOutcome {
  failed: StepFailure | null
  rollback: { failed: StepFailure | null; to?: UpdateTarget } | null
}

/** The step as it failed: a `StepError` carries the command's output, anything else its message. */
function failureOf(step: UpdateStep, error: unknown): StepFailure {
  return { step, output: error instanceof Error ? error.message : String(error), ...(error instanceof CheckoutMoved && { moved: true as const }) }
}

/**
 * Runs the steps; on the first failure runs its rollback, which goes on past a failed `stop` (the service may be down
 * already) and ends at any other failure.
 */
export async function runSteps(plan: StepPlan, act: (step: UpdateStep, rollback: boolean) => Promise<void>): Promise<StepsOutcome> {
  const steps = stepsOf(plan)
  for (const [index, step] of steps.entries()) {
    try {
      await act(step, false)
    } catch (error) {
      const failed = failureOf(step, error)
      const back = rollbackOf(plan.mode, step, plan.package !== undefined, steps.slice(0, index + 1).includes('stop'))
      return { failed, rollback: back.length === 0 ? null : { failed: await rollBack(back, act) } }
    }
  }
  return { failed: null, rollback: null }
}

async function rollBack(steps: UpdateStep[], act: (step: UpdateStep, rollback: boolean) => Promise<void>): Promise<StepFailure | null> {
  for (const step of steps) {
    try {
      await act(step, true)
    } catch (error) {
      if (step !== 'stop') return failureOf(step, error)
    }
  }
  return null
}
