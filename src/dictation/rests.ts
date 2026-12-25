import type { Notice } from '../notice/notice.js'

/** Who refused and is left out for a while; the name holds the key too, so a new key is tried at once. */
export class Rests {
  private readonly refused = new Map<string, { until: number; why: Notice }>()

  why(name: string): Notice | undefined {
    const found = this.refused.get(name)
    return found !== undefined && found.until > Date.now() ? found.why : undefined
  }

  rest(name: string, why: Notice, ms: number): void {
    this.refused.set(name, { until: Date.now() + ms, why })
  }
}
