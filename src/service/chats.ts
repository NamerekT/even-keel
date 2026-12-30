import { chatBlock, type AccountView } from '../account/model.js'
import { ProjectChats } from '../chats/chats.js'
import type { ChatMachines } from '../chats/model.js'
import { pickedOf, placeOf, placesOf, type ChatPlaceDeps } from '../chats/places.js'
import { ChatStore } from '../chats/store.js'
import { LOGBOOK_SERVER } from '../logbook/server.js'
import type { MachineServices } from '../machine/services.js'
import { replyParts } from '../sessions/ask.js'
import { typedText } from '../sessions/commandPrompt.js'
import type { ServiceContext } from '../service.js'
import { asksThroughTasks } from '../taskmcp/asks.js'
import { TASKS_SERVER } from '../taskmcp/server.js'
import type { LinkedMachine } from './machine-link.js'
import { chatArchived } from './secret-requests.js'

type ChatsContext = Pick<ServiceContext, 'configStore' | 'db' | 'keptSecrets' | 'machineLink' | 'mailbox' | 'packages' | 'promptLanguage' | 'raised' | 'secretRequests' | 'stateChanged' | 'writes'>

/** How often the chats keep what their sessions said and the day-old ones go to the archive. */
export const CHATS_SWEEP_MS = 60_000

type ChatLink = Pick<LinkedMachine, 'own' | 'services' | 'mirror'> & { network: Pick<LinkedMachine['network'], 'connected'> }

/**
 * The chats' commands to a machine: the own one's, else those of a machine elsewhere connected now. A mirror outlives
 * its machine's connection and its calls wait for the machine to come back, so it alone does not count (BTN-1739).
 */
export const chatServicesOf =
  (link: ChatLink) =>
  (machine: string): Pick<MachineServices, 'chat' | 'chats'> | undefined => {
    if (machine === link.own()) return link.services
    return link.network.connected(machine) ? link.mirror(machine)?.services() : undefined
  }

interface OpenCards {
  cards: () => ReadonlyArray<{ chat: string | null }>
}

/** Whether a card of the chat waits for the user on the page: a secret request or what its browser asks. */
export const cardAsked =
  (ctx: { secretRequests: OpenCards; machineLink: { consents: OpenCards } }) =>
  (chat: string): boolean =>
    [ctx.secretRequests, ctx.machineLink.consents].some((open) => open.cards().some((card) => card.chat === chat))

/** The folders of a machine's accounts panel as the chats take them, each with why no chat starts there. */
export const chatAccountsOf = (panel: Pick<AccountView, 'accounts'> | null) =>
  panel?.accounts.map((entry) => ({ key: entry.key, agent: entry.agent, held: chatBlock(panel.accounts, entry.key) }))

/**
 * The project chats on the hub (BTN-1230, `docs/sessions/project-chats.md`): their store and the machine of each chat —
 * the one the "New session" window named (BTN-1614), else the first that can take it (`placesOf`), those turned on in the
 * project before the ones turned off.
 */
export async function wireProjectChats(ctx: ChatsContext): Promise<ProjectChats> {
  const link = ctx.machineLink
  const store = await ChatStore.open({ db: ctx.db, writes: ctx.writes })
  const places: ChatPlaceDeps = {
    repo: (project) => ctx.configStore.current.projects[project],
    own: () => link.own(),
    pool: (project) => link.network.poolOf(project),
    listed: (project) => link.network.listedOf(project),
    live: () => link.network.live(),
    connected: (machine) => link.network.connected(machine),
    folderOf: async (machine, project) => (await link.network.foldersOf(machine)).find((entry) => entry.project === project)?.folder,
  }
  /** A machine's accounts panel as its mirror has it, each folder with the limits the hub keeps for it. */
  const panelOf = (machine: string): AccountView | null => {
    const page = link.mirror(machine)?.page
    const panel = page?.panel()
    if (page === undefined || panel === undefined) return null
    return { ...panel, accounts: panel.accounts.map((entry) => ({ ...entry, limits: page.limits(entry.key) })) }
  }
  const machines = async (project: string): Promise<ChatMachines> => {
    const options = await placesOf(places, project)
    const own = link.own()
    const names = link.network.names()
    return {
      picked: pickedOf(options),
      machines: options.map((option) => ({
        id: option.machine,
        name: names[option.machine] ?? option.machine,
        own: option.machine === own,
        block: option.block,
        accounts: option.machine === own ? null : panelOf(option.machine),
      })),
    }
  }
  return new ProjectChats({
    store,
    raised: ctx.raised,
    placeOf: (project, machine) => placeOf(places, project, machine),
    machines,
    services: chatServicesOf(link),
    sessions: (machine) => link.mirror(machine)?.page.sessions() ?? [],
    cardAsked: cardAsked(ctx),
    machineName: (machine) => link.network.names()[machine] ?? machine,
    logbook: (project, packages) => ctx.packages.bringsServer(project, LOGBOOK_SERVER, packages),
    asks: (project, agent, packages) => asksThroughTasks(agent) && ctx.packages.bringsServer(project, TASKS_SERVER, packages),
    accounts: (machine) => chatAccountsOf(panelOf(machine)),
    language: (project) => ctx.promptLanguage(project),
    changed: () => ctx.stateChanged(),
    archived: (id, successor) => void chatArchived(ctx, id, successor),
    log: (line) => console.log(line),
    now: () => new Date(),
    ceiling: () => ctx.configStore.current.chatSessions,
    // The mailbox keeps a chat command as typed, as the machine's does: the hook expands it when it delivers the message.
    hubMail: {
      elsewhere: (machine) => machine !== link.own(),
      post: (chat, sessionId, prompt) => {
        const { text, files } = replyParts(prompt, null)
        ctx.mailbox.post(chat, sessionId, typedText(text), files)
      },
    },
  })
}
