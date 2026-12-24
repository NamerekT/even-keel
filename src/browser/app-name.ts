/** The names both ends know, the page of the hub too: nothing of the service is imported here. */

/** A session's chat as the app's page names it: a task's key is not unique among the projects. */
export const chatKey = (project: string, chat: string): string => `${project}/${chat}`

/** A session's tab in the app as the app's page names it (`AgentTabs` of `bridge.d.ts`). */
export const agentTabId = (chat: string, name: string): string => `agent:${chat}/${name}`
