/** What the next answer names of it at most: the newest. */
const SHOWN = 12
const KEPT = 200

/**
 * What a person did in a tab since the agent's last answer, in words: the same thing done again in a row is counted, and
 * what is typed is never repeated.
 */
export class Did {
  private readonly items: Array<{ what: string; times: number; counted: boolean }> = []
  private cut = 0

  /** `counted` — how many times matters: a press and not a scroll. */
  add(what: string, counted = false): void {
    const last = this.items.at(-1)
    if (last?.what === what) last.times++
    else if (this.items.push({ what, times: 1, counted }) > KEPT) {
      this.items.shift()
      this.cut++
    }
  }

  /** One line, or none; told once. */
  take(): string[] {
    const items = this.items.splice(0)
    const cut = this.cut + Math.max(items.length - SHOWN, 0)
    this.cut = 0
    if (items.length === 0) return []
    const said = items.slice(-SHOWN).map(({ what, times, counted }) => (counted && times > 1 ? `${what} (${times} times)` : what))
    return [`the person in this tab meanwhile: ${cut > 0 ? `${cut} earlier things, then ` : ''}${said.join('; ')}`]
  }
}
