import { DatabaseHeldError } from './owner.js'
import { ServerWaitError } from './postgres-client.js'

export interface BlockedPage {
  update(error: unknown): void
  close(): Promise<void>
}

const passes = (error: unknown) => error instanceof DatabaseHeldError || error instanceof ServerWaitError

/**
 * Only a held database and a Postgres that does not let in yet are transient; a failed migration keeps the page blocked
 * until a restart.
 */
export async function startWithStorageRetry(deps: {
  prepare(): Promise<void>
  blocked(error: unknown): Promise<BlockedPage>
  log(line: string): void
}): Promise<boolean> {
  let page: BlockedPage | undefined
  for (;;) {
    try {
      await deps.prepare()
      break
    } catch (error) {
      if (page === undefined) page = await deps.blocked(error)
      else page.update(error)
      if (!passes(error)) return false
      await new Promise<void>((resolve) => setTimeout(resolve, 3_000))
    }
  }
  if (page !== undefined) {
    await page.close()
    deps.log('storage: database opened after waiting; starting the service')
  }
  return true
}
