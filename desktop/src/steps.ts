import { tidyOutput } from './run.js'

export interface StepsView<Step, Failure> {
  at: 'steps'
  steps: readonly Step[]
  now: Step
  /** Why `now` failed; `null` — it goes on. */
  failure: Failure | null
  output: string
}

/** A way to set Even Keel up: what it asks first (`Asked`), then steps one after another, and a retry from the one that failed. */
export abstract class Steps<Step extends string, Failure extends string, Asked> {
  view: Asked | StepsView<Step, Failure> | { at: 'checking' } = { at: 'checking' }
  private steps: StepsView<Step, Failure> | null = null
  private busy = false

  constructor(private readonly changed: () => void) {}

  protected abstract take(step: Step): Promise<Failure | null>
  /** Every step is done. */
  protected abstract done(): void

  retry(): Promise<void> {
    return this.alone(async () => {
      if (this.steps !== null) await this.go(this.steps.steps, this.steps.now)
    })
  }

  /** One thing at a time: a press while it works does nothing. */
  protected async alone(act: () => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await act()
    } finally {
      this.busy = false
    }
  }

  protected show(view: Asked | { at: 'checking' }): void {
    this.steps = null
    this.view = view
    this.changed()
  }

  protected async go(steps: readonly Step[], from: Step = steps[0]!): Promise<void> {
    for (const now of steps.slice(steps.indexOf(from))) {
      this.showSteps({ at: 'steps', steps, now, failure: null, output: '' })
      const failure = await this.take(now)
      if (failure === null) continue
      this.showSteps({ at: 'steps', steps, now, failure, output: this.steps?.output ?? '' })
      return
    }
    this.done()
  }

  /** What the command of the step has printed so far. */
  protected printed(output: string): void {
    if (this.steps !== null) this.showSteps({ ...this.steps, output: tidyOutput(output) })
  }

  private showSteps(view: StepsView<Step, Failure>): void {
    this.steps = view
    this.view = view
    this.changed()
  }
}
