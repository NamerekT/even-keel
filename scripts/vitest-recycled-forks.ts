import { ForksPoolWorker, type PoolRunnerInitializer, type PoolTask, type WorkerRequest } from 'vitest/node'

const NAME = 'recycled-forks'

/**
 * Vitest's `forks` pool whose shared worker is replaced after `limit` test files (docs/tests.md, "The unit suite's
 * speed"). Vitest itself has a limit by memory for the vm pools only.
 */
export function recycledForks(limit: number): PoolRunnerInitializer {
  return { name: NAME, createPoolWorker: (options) => new RecycledForksWorker(options, limit) }
}

class RecycledForksWorker extends ForksPoolWorker {
  // Not `forks`: under that name Vitest makes its own worker.
  override readonly name = NAME
  private readonly limit: number
  private files = 0
  private environment: string | undefined

  constructor(options: ConstructorParameters<typeof ForksPoolWorker>[0], limit: number) {
    super(options)
    this.limit = limit
  }

  override send(message: WorkerRequest): void {
    if (message.type === 'run' || message.type === 'collect') {
      this.files += message.context.files.length
      this.environment = JSON.stringify(message.context.environment)
    }
    super.send(message)
  }

  // Asked instead of Vitest's own comparison of the environments, so it compares them too.
  canReuse(task: PoolTask): boolean {
    return this.files < this.limit && JSON.stringify(task.context.environment) === this.environment
  }
}
