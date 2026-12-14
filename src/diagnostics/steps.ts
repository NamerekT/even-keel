/** How long each step of one piece of work took, for its line in the log: `the note 3 ms, the machine 2050 ms`. */
export class Steps {
  private readonly took: string[] = []

  constructor(private readonly now: () => number = () => performance.now()) {}

  async time<T>(step: string, work: () => Promise<T>): Promise<T> {
    const from = this.now()
    try {
      return await work()
    } finally {
      this.took.push(`${step} ${Math.round(this.now() - from)} ms`)
    }
  }

  toString(): string {
    return this.took.join(', ')
  }
}
