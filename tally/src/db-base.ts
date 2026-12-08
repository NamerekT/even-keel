import type pg from 'pg'

/** The client and the write helpers every part of `TallyDb` shares. */
export abstract class DbBase {
  protected constructor(protected readonly client: pg.Client) {}

  protected async upsert(sql: string, rows: Map<string, object> | object[]): Promise<void> {
    const list = Array.isArray(rows) ? rows : [...rows.values()]
    if (list.length === 0) return
    await this.client.query(sql, [JSON.stringify(list.map(snake))])
  }

  protected async transaction(work: () => Promise<void>): Promise<void> {
    await this.client.query('begin')
    try {
      await work()
      await this.client.query('commit')
    } catch (error) {
      await this.client.query('rollback')
      throw error
    }
  }
}

export function snake(row: object): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    result[key.replace(/([a-z])([A-Z0-9])/g, '$1_$2').toLowerCase()] = value
  }
  return result
}
