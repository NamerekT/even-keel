/** The work's answer, or `undefined` when it has not come in time; the work itself goes on. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
