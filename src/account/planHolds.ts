/** How long a folder whose plan was refused stays held before a launch tries it again (BTN-2013). */
export const PLAN_RETRY_MS = 60 * 60_000

/**
 * Account folders whose subscription the CLI refused to a session (`oauth_org_not_allowed`: the plan ran out or a
 * payment is past due) while `auth status` still names the plan (BTN-2013). A folder is held until it signs in anew
 * (`login`, its sign-in's end, changes) or `PLAN_RETRY_MS` after the refusal: a renewal on claude.ai shows nowhere, so
 * the next launch finds out, at the cost of one refused start an hour. A refusal is kept once over, so the same failed
 * session seen again does not hold the folder anew. A Copilot folder GitHub refuses is held the same way (BTN-2729),
 * and let go as soon as it answers again (`answered`).
 */
export class PlanHolds {
  private readonly refusals = new Map<string, { at: string; login: number | null; over: boolean; silent?: true }>()

  /** Notes the refusal at `at`; whether it is a new one. */
  note(key: string, at: string, login: number | null): boolean {
    const known = this.refusals.get(key)
    if (known !== undefined && Date.parse(known.at) >= Date.parse(at)) return false
    this.refusals.set(key, { at, login, over: false })
    return true
  }

  /**
   * Whether the folder's account answered a read. A held one that stopped answering and answers again is let go; one
   * that answered all along is not, or a refusal the read does not see would be retried at every read. True — let go.
   */
  answered(key: string, ok: boolean): boolean {
    const known = this.refusals.get(key)
    if (known === undefined || known.over) return false
    if (!ok) known.silent = true
    else if (known.silent === true) known.over = true
    return known.over
  }

  /** When the folder's plan was refused, while that holds it; `undefined` — not held. */
  of(key: string, now: Date, login: number | null): string | undefined {
    const known = this.refusals.get(key)
    if (known === undefined || known.over) return undefined
    if (known.login !== login || now.getTime() - Date.parse(known.at) >= PLAN_RETRY_MS) {
      known.over = true
      return undefined
    }
    return known.at
  }
}
