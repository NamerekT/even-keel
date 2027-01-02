import type { IncomingMessage } from 'node:http'
import type { Visitor } from '../guard.js'
import { fail } from '../notice/notice.js'
import { writerOf } from '../server-app.js'
import type { ServerDeps } from '../server.js'
import { numberOf, projectOf, textOf } from '../server-request.js'
import type { ChatMessageIn, ProjectChats } from './chats.js'
import { ARCHIVE_PAGE_MAX, type ChatChoice } from './model.js'

type Query = (deps: ServerDeps, body: Record<string, unknown>, request: IncomingMessage, visitor: Pick<Visitor, 'device'>) => Promise<unknown>

/** A message carries its files whole, as an answer from the page does. */
const MESSAGE_BYTES = 64 * 1024 * 1024
export const CHATS_BODY_LIMITS: Record<string, number> = { '/api/chats/send': MESSAGE_BYTES, '/api/chats/renew': MESSAGE_BYTES }

/** The page's calls on the project chats (BTN-1230, `docs/sessions/project-chats.md`); each answers with its result. */
export const CHATS_QUERIES: Record<string, Query> = {
  'chats/list': async (deps, body) => ({ chats: chats(deps).list(projectOf(body)), choice: chats(deps).choice(projectOf(body)) }),
  'chats/archive': (deps, body) => chats(deps).archived(projectOf(body), textOf(body.words ?? '', 'words'), pageOf(body), sizeOf(body)),
  'chats/chat': (deps, body) => chats(deps).card(idOf(body)),
  'chats/continuations': (deps, body) => chats(deps).continuations(idOf(body)),
  'chats/machines': (deps, body) => chats(deps).machines(projectOf(body)),
  'chats/create': (deps, body) => chats(deps).create(projectOf(body), choiceOf(body), optionalText(body.machine, 'machine') ?? undefined),
  'chats/remember': async (deps, body) => {
    await chats(deps).remember(projectOf(body), choiceOf(body), optionalText(body.machine, 'machine') ?? undefined)
    return {}
  },
  'chats/send': async (deps, body, _request, visitor) => {
    const [id, message] = [idOf(body), messageOf(body)]
    const project = await chats(deps).projectOfChat(id)
    // Before the send: the session may ask for a tab as soon as it has the message.
    if (project !== undefined) deps.apps?.wrote(project, id, writerOf(body), visitor.device?.id)
    return chats(deps).send(id, message)
  },
  'chats/packages': (deps, body) => {
    const packages = packagesOf(body.packages)
    if (packages === undefined) throw fail('request.required', { field: 'packages' })
    return chats(deps).choosePackages(idOf(body), packages)
  },
  'chats/renew': async (deps, body, _request, visitor) => {
    const card = await chats(deps).renew(idOf(body), messageOf(body), choiceOf(body), optionalText(body.machine, 'machine') ?? undefined)
    deps.apps?.wrote(card.project, card.id, writerOf(body), visitor.device?.id)
    return card
  },
  'chats/continue': (deps, body) => chats(deps).continueEarly(idOf(body), choiceOf(body), optionalText(body.machine, 'machine') ?? undefined),
  'chats/rename': (deps, body) => chats(deps).rename(idOf(body), textOf(body.name ?? '', 'name')),
  'chats/read': async (deps, body) => {
    chats(deps).read(idOf(body))
    return {}
  },
  'chats/hide': async (deps, body) => {
    await chats(deps).archive(idOf(body))
    return {}
  },
  'chats/delete': async (deps, body) => {
    await chats(deps).remove(idOf(body))
    return {}
  },
}

function chats({ chats }: ServerDeps): ProjectChats {
  if (chats === undefined) throw fail('chats.unknown', {})
  return chats
}

const idOf = (body: Record<string, unknown>): string => {
  const id = textOf(body.id, 'id')
  if (id === '') throw fail('request.required', { field: 'id' })
  return id
}

function pageOf(body: Record<string, unknown>): number {
  const page = body.page === undefined ? 0 : numberOf(body.page, 'page')
  if (!Number.isInteger(page) || page < 0) throw fail('request.required', { field: 'page' })
  return page
}

function sizeOf(body: Record<string, unknown>): number {
  const size = numberOf(body.size, 'size')
  if (!Number.isInteger(size) || size < 1 || size > ARCHIVE_PAGE_MAX) throw fail('request.required', { field: 'size' })
  return size
}

const optionalText = (raw: unknown, field: string): string | null => (raw === null || raw === undefined || raw === '' ? null : textOf(raw, field))

function choiceOf(body: Record<string, unknown>): ChatChoice {
  const account = textOf(body.account, 'account')
  if (account === '') throw fail('request.required', { field: 'account' })
  const packages = packagesOf(body.packages)
  return { account, model: optionalText(body.model, 'model'), effort: optionalText(body.effort, 'effort'), ...(packages !== undefined && { packages }) }
}

/** The chat's own choice of packages (BTN-1696): an object of name and on or off; absent — none sent. */
function packagesOf(raw: unknown): Record<string, boolean> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw) || !Object.values(raw).every((value) => typeof value === 'boolean')) throw fail('request.required', { field: 'packages' })
  return raw as Record<string, boolean>
}

function messageOf(body: Record<string, unknown>): ChatMessageIn {
  const { answers, files } = body
  const answered = typeof answers === 'object' && answers !== null && !Array.isArray(answers) ? Object.entries(answers) : []
  const sent = Array.isArray(files) ? files : []
  if (!answered.every(([, value]) => typeof value === 'string')) throw fail('request.required', { field: 'answers' })
  if (!sent.every((file) => typeof file?.name === 'string' && typeof file?.data === 'string')) throw fail('request.required', { field: 'files' })
  const sendId = optionalText(body.sendId, 'sendId')
  return {
    text: typeof body.text === 'string' ? body.text : '',
    answers: Object.fromEntries(answered) as Record<string, string>,
    files: sent.map((file: { name: string; data: string }) => ({ name: file.name, data: Buffer.from(file.data, 'base64') })),
    ...(sendId !== null && { sendId }),
    ...(body.goOn === true && { goOn: true as const }),
  }
}
