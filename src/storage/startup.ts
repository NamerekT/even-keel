import { noticeOf } from '../notice/notice.js'
import { DatabaseHeldError } from './owner.js'
import { ServerWaitError } from './postgres-client.js'

export interface BlockedPage {
  /** `asked` — the outcome of the try the page's form called: the same refusal again is news for it (BTN-2854). */
  update(error: unknown, asked: boolean): void
  close(): Promise<void>
}

const passes = (error: unknown) => error instanceof DatabaseHeldError || error instanceof ServerWaitError

/** A wrong setting of the database's Postgres: the page's form fixes it (BTN-2163), no restart needed. */
const FIXED_BY_FORM = new Set(['storage.serverSettings', 'storage.serverOld', 'storage.serverEncoding', 'storage.serverForeign'])
const fixedByForm = (error: unknown) => FIXED_BY_FORM.has(noticeOf(error).code)

/**
 * Only a held database and a Postgres that does not let in yet are transient; a wrong setting of the Postgres waits for
 * the page's form, which calls `retry`; a failed migration keeps the page blocked until a restart.
 */
export async function startWithStorageRetry(deps: {
  prepare(): Promise<void>
  blocked(error: unknown, retry: () => void): Promise<BlockedPage>
  log(line: string): void
}): Promise<boolean> {
  let page: BlockedPage | undefined
  let wake = () => {}
  let asked = false
  const retry = () => {
    asked = true
    wake()
  }
  for (;;) {
    const forForm = asked
    try {
      asked = false
      await deps.prepare()
      break
    } catch (error) {
      if (page === undefined) page = await deps.blocked(error, retry)
      else page.update(error, forForm)
      const transient = passes(error)
      if (!transient && !fixedByForm(error)) return false
      if (asked) continue
      await new Promise<void>((resolve) => {
        const timer = transient ? setTimeout(resolve, 3_000) : undefined
        wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      wake = () => {}
    }
  }
  if (page !== undefined) {
    await page.close()
    deps.log('storage: database opened after waiting; starting the service')
  }
  return true
}
