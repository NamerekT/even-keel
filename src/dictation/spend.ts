import { randomUUID } from 'node:crypto'
import { costRows, type ModelUsage } from '../../tally/src/classify.js'
import { inTransaction, type Db } from '../storage/database.js'

const ENTRYPOINT = 'chat-dictation'

/** Writes the tokens of one dictation into the ledger Tally reads the badge's translations from. */
export async function keepSpend(db: Db, usage: ModelUsage[], account: string, at: number): Promise<void> {
  const id = randomUUID()
  const rows = costRows(id, usage, account, new Date(at).toISOString()).map((row) => ({
    ...row, messageId: `${ENTRYPOINT}:${id}:${row.model}`, entrypoint: ENTRYPOINT,
  }))
  await inTransaction(db, async (tx) => {
    for (const row of rows) await tx.query('insert into badge_translation_spend (message_id, message) values ($1, $2) on conflict do nothing', [row.messageId, JSON.stringify(row)])
  })
}
