import { httpTransient } from '../tracker/transient.js'
import { ForgejoHttpError } from './api.js'

/** A refusal of Forgejo that passes by itself (`ImportSource.transient`). */
export const forgejoTransient = (error: unknown): boolean => httpTransient(error, (each) => (each instanceof ForgejoHttpError ? each.status : undefined))
