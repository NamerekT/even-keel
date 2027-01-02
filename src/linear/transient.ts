import { httpTransient } from '../tracker/transient.js'

export class LinearHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** A refusal of Linear that passes by itself: an import reads again, a copy into it goes on after a pause. */
export const linearTransient = (error: unknown): boolean => httpTransient(error, (each) => (each instanceof LinearHttpError ? each.status : undefined))
