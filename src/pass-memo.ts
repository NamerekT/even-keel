/**
 * Answers kept until the current synchronous run ends, as `AccountHomes.list` keeps its own (BTN-680): one state build or
 * facts read asks the same thing many times with no pass around it (BTN-2158). What changes the answer's input inside
 * the run calls `forget`.
 */
export class RunMemo {
  private kept: Map<string, unknown> | undefined

  of<T>(key: string, compute: () => T): T {
    let kept = this.kept
    if (kept === undefined) {
      const fresh = new Map<string, unknown>()
      kept = this.kept = fresh
      queueMicrotask(() => {
        if (this.kept === fresh) this.kept = undefined
      })
    }
    if (kept.has(key)) return kept.get(key) as T
    const value = compute()
    kept.set(key, value)
    return value
  }

  forget(): void {
    this.kept = undefined
  }
}

/**
 * Answers kept for one pass of reads that ask the same thing many times, such as one computation of the machine's
 * facts. Outside a pass every read computes anew. The pass must not change what its reads depend on.
 */
export class PassMemo {
  private kept: Map<string, unknown> | undefined

  run<T>(body: () => T): T {
    if (this.kept !== undefined) return body()
    this.kept = new Map()
    try {
      return body()
    } finally {
      this.kept = undefined
    }
  }

  of<T>(key: string, compute: () => T): T {
    if (this.kept === undefined) return compute()
    if (this.kept.has(key)) return this.kept.get(key) as T
    const value = compute()
    this.kept.set(key, value)
    return value
  }
}
