import type { SetupStep, SetupView } from './setup.js'
import type { StepsView } from './steps.js'
import type { Texts } from './texts.js'

/** What a button of the setup's screen does; `site` — the download page of Node.js. */
export type SetupAct = 'begin' | 'node' | 'site' | 'retry' | 'open' | 'hub' | 'back'

export interface SetupButton<Act = SetupAct> {
  label: string
  act: Act
}

/** What a person chooses before the steps. */
export interface SetupForm<Act> {
  choices: { label: string; hint: string; act: Act; on: boolean }[]
  /** `null` — nothing to count with this choice. */
  count: { label: string; hint: string; value: number; less: boolean; more: boolean; lessLabel: string; moreLabel: string } | null
  folder: { label: string; hint: string; path: string; change: string }
  notes: string[]
}

/** The setup's one screen, ready to draw: `shell.cts` knows nothing of what the steps are. */
export interface SetupScreen<Act = SetupAct> {
  title: string
  /** `null` — the steps speak for themselves. */
  hint: string | null
  /** A folder or a file the hint speaks of. */
  path: string | null
  form: SetupForm<Act> | null
  steps: { label: string; state: 'done' | 'now' | 'failed' | 'next' }[]
  failure: string | null
  /** The command's own words under "What it printed"; empty — nothing to unfold. */
  output: string
  outputLabel: string
  /** The first one is the main one. */
  buttons: SetupButton<Act>[]
}

export const blankScreen = ({ setup }: Texts): SetupScreen<never> => ({ title: '', hint: null, path: null, form: null, steps: [], failure: null, output: '', outputLabel: setup.output, buttons: [] })

/** Each step with how far it is. */
export function stepsOf<Step extends string>({ steps, now, failure }: StepsView<Step, unknown>, labels: Record<Step, string>): SetupScreen['steps'] {
  const at = steps.indexOf(now)
  return steps.map((step, index) => ({ label: labels[step], state: index < at ? 'done' : index > at ? 'next' : failure === null ? 'now' : 'failed' }))
}

export function setupScreenOf(view: SetupView, texts: Texts): SetupScreen {
  const { setup } = texts
  const screen = (title: string, hint: string | null, buttons: SetupButton[]): SetupScreen => ({ ...blankScreen(texts), title, hint, buttons })
  const back: SetupButton = { label: texts.back, act: 'back' }
  switch (view.at) {
    case 'checking':
      return screen(setup.checking, null, [])
    case 'hub':
      return screen(setup.hereTitle, setup.hereHint, [{ label: texts.open, act: 'open' }, back])
    case 'machine':
      return screen(setup.machineTitle, setup.machineHint(view.hub), [{ label: setup.toHub, act: 'hub' }, back])
    case 'taken':
      return screen(setup.takenTitle, setup.takenHint(view.port), [{ label: setup.again, act: 'begin' }, back])
    case 'node': {
      const { old, winget } = view
      const hint = [old === null ? setup.nodeNone : setup.nodeOld(old), winget ? setup.nodeWinget : setup.nodeByHand].join(' ')
      const buttons: SetupButton[] = winget ? [{ label: old === null ? setup.nodeInstall : setup.nodeUpdate, act: 'node' }] : [{ label: setup.nodeSite, act: 'site' }, { label: setup.again, act: 'begin' }]
      return screen(setup.nodeTitle, hint, [...buttons, back])
    }
    case 'steps': {
      const { steps, now, failure, output } = view
      const buttons: SetupButton[] = failure === null ? [] : [{ label: texts.retry, act: 'retry' }, ...(now === 'node' ? [{ label: setup.nodeSite, act: 'site' as const }] : []), back]
      return {
        ...screen(steps.length > 1 ? setup.title : setup.opening, failure !== null ? null : steps.length > 1 ? hintOf(now, texts) : setup.openingHint, buttons),
        steps: steps.length > 1 ? stepsOf(view, setup.steps) : [],
        failure: failure === null ? null : setup.failure[failure],
        output,
      }
    }
  }
}

const hintOf = (step: SetupStep, { setup }: Texts): string => (step === 'node' ? setup.nodeWait : setup.wait)
