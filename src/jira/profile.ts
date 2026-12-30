import type { ProfileAccount, TrackerProject } from '../tracker/source.js'
import { JiraApi, JIRA_MCP_TOKEN, siteUrl } from './api.js'
import { checkJiraMcp } from './mcp.js'

/** The most a `projects` answer lists. */
const LIMIT = 50

/** The profile is named by the site: one account may sign in to several. */
export async function jiraAccount(values: Readonly<Record<string, string>>, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<ProfileAccount> {
  const { user } = await JiraApi.open(values, timeoutMs, fetchImpl)
  if (values[JIRA_MCP_TOKEN]) await checkJiraMcp(values, timeoutMs, fetchImpl)
  const host = new URL(siteUrl(values)).hostname.replace(/\.atlassian\.net$/, '')
  return { login: user.emailAddress || user.displayName, name: host, expiresAt: null, user: { id: user.accountId, name: user.displayName || user.accountId } }
}

/** Rovo's `atlassianUserInfo` answers the account id alone (EKR-274): the name comes from REST, with the profile's token. */
export async function jiraPersonName(values: Readonly<Record<string, string>>, accountId: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  const { api } = await JiraApi.open(values, timeoutMs, fetchImpl)
  const { displayName } = await api.rest<{ displayName?: string }>(`/user?accountId=${encodeURIComponent(accountId)}`)
  return displayName || undefined
}

export async function jiraProjects(values: Readonly<Record<string, string>>, query: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<TrackerProject[]> {
  const { api } = await JiraApi.open(values, timeoutMs, fetchImpl)
  const { values: projects } = await api.rest<{ values: { key: string; name: string }[] }>(`/project/search?maxResults=${LIMIT}&query=${encodeURIComponent(query.trim())}`)
  return projects.map((project) => ({ key: project.key, name: project.name }))
}
