import { httpTransient } from '../tracker/transient.js'
import { JiraHttpError } from './api.js'

/** A refusal of Jira that passes by itself (`ImportSource.transient`). */
export const jiraTransient = (error: unknown): boolean => httpTransient(error, (each) => (each instanceof JiraHttpError ? each.status : undefined))
