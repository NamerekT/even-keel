import { englishOf, noticeOf } from '../notice/notice.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { ToolSpec } from '../taskmcp/tools.js'
import { keptInstructions } from './kept.js'
import { outcomesText, SECRET_TOOL, type SecretResult } from './outcome.js'
import type { PackageKey } from './package-key.js'
import type { SecretCall, SecretCaller, SecretField } from './requests.js'
import type { KeptSecretView } from './store.js'

/** The server of the `secrets` plugin: its name in the plugin's `.mcp.json`. */
export const SECRETS_SERVER = 'secrets'
/** The gateway's path of the server: a package route whose entry is a local address with this path. */
export const SECRETS_PATH = '/secrets'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_TEXT = 500
const MAX_FIELDS = 8

/** A server entry whose address is the gateway's own secrets server (the `secrets` plugin's `.mcp.json`). */
export function isSecretsUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    return LOCAL_HOSTS.has(parsed.hostname) && parsed.pathname === SECRETS_PATH
  } catch {
    return false
  }
}

export interface SecretsMcpDeps {
  ask(caller: SecretCaller, ask: SecretCall): Promise<SecretResult[]>
  /** The kept secrets within the caller's reach, for the server's `instructions` (BTN-2190). Absent — none named. */
  kept?(caller: SecretCaller): KeptSecretView[]
  /** The package key a request's field names, as `packageKeyOf` checks it; a string — why it is refused. Absent — none checked. */
  packageKey?(project: string, pkg: string, key: string): PackageKey | string
}

type Message = Record<string, unknown>

class Refused extends Error {}

const TOOL: ToolSpec = {
  name: SECRET_TOOL,
  description:
    "Asks the user for a secret (an API key, a password, a code) without it passing through you: the user types it on Even Keel's page and Even Keel keeps it. " +
    'Never ask for a secret in chat. Ask for a login and its password in one call: fields takes several secrets, one card, and each is a secret of its own. ' +
    'A secret Even Keel keeps already is not asked for again: the answer says so and how to use it; new and replace say why you ask all the same. ' +
    'The call waits for the answer up to 10 minutes; "still waiting" means call it again with the same arguments. ' +
    "You get only whether each secret was given or declined, never the value; a given secret that is not a package's key goes into a shell command as {{secret:<name>}} through node \"$EVEN_KEEL_EXEC\" exec -- <command>.",
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'short name of one secret: letters, digits, ".", "_" and "-", e.g. photos-api-key; instead of fields' },
      label: { type: 'string', description: 'what the field is called for the user, e.g. "Password"; optional, the name by default' },
      mask: {
        type: 'boolean',
        description: 'whether the field hides what is typed: true by default; false only for what is no secret to look at, like an e-mail, a login or an address; a password, a key or a code stays hidden',
      },
      fields: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_FIELDS,
        description: 'several secrets in one card instead of name, e.g. a login and its password; each has its own name, label, mask and, with package, key',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'short name of the secret, as name' },
            label: { type: 'string', description: 'what the field is called for the user' },
            mask: { type: 'boolean', description: 'as mask: true by default' },
            key: { type: 'string', description: "the key (variable) of the package's server this secret is for; with package" },
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
      why: { type: 'string', description: 'what you need it for, one sentence the user reads' },
      service: { type: 'string', description: 'the site or service it is for, e.g. mail.example.com' },
      package: {
        type: 'string',
        description:
          "an Even Keel package, on in this project, whose MCP server takes the secrets as keys; with key of each secret. Its server gets the value behind Even Keel's gateway, for every session of the project, while the secret is kept; you never see it",
      },
      key: { type: 'string', description: "the key (variable) of the package's server the secret is for, e.g. PHOTOS_API_KEY; with package and name" },
      new: { type: 'boolean', description: 'true: none of the kept secrets of this service will do, this is another one; only after an answer that listed them' },
      replace: { type: 'boolean', description: 'true: the kept secret of this name no longer works (revoked, expired) and the user should give a new value; asks for every secret of the call' },
    },
    required: ['why', 'service'],
    additionalProperties: false,
  },
}

/**
 * Even Keel's secrets MCP server (BTN-2075, `docs/sessions/secrets.md`), answered in the hub's gateway: a session asks
 * for a secret and the call holds until the user gives or declines it on the page. The model gets the outcome only.
 */
export class SecretsMcp {
  constructor(
    private readonly deps: SecretsMcpDeps,
    private readonly version: string,
  ) {}

  /** The reply to one JSON-RPC message; `null` for a notification or a reply of the client. */
  async handle(message: Message, scope: TasksScope): Promise<Message | null> {
    const { id, method } = message
    if (id === undefined || id === null || typeof method !== 'string') return null
    const params = typeof message.params === 'object' && message.params !== null ? (message.params as Message) : {}
    const result = (value: unknown): Message => ({ jsonrpc: '2.0', id, result: value })
    switch (method) {
      case 'initialize': {
        const caller = callerOf(scope)
        const instructions = caller === null ? undefined : keptInstructions(this.deps.kept?.(caller) ?? [])
        return result({
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'even-keel-secrets', version: this.version },
          ...(instructions === undefined ? {} : { instructions }),
        })
      }
      case 'ping':
        return result({})
      case 'tools/list':
        return result({ tools: [TOOL] })
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as Message) : {}
        try {
          if (name !== TOOL.name) throw new Refused(`there is no tool ${name}`)
          return result({ content: [{ type: 'text', text: await this.request(args, scope) }] })
        } catch (error) {
          const text = error instanceof Refused ? error.message : englishOf(noticeOf(error))
          return result({ content: [{ type: 'text', text }], isError: true })
        }
      }
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
    }
  }

  private async request(args: Message, scope: TasksScope): Promise<string> {
    const caller = callerOf(scope)
    if (caller === null) {
      throw new Refused('Even Keel cannot tell which session asks: only a session Even Keel started (a chain task or a project chat) can request a secret.')
    }
    let ask = askOf(args)
    if (ask.package !== undefined && this.deps.packageKey !== undefined) {
      let pool: string | undefined
      const fields: SecretField[] = []
      for (const field of ask.fields) {
        const bound = this.deps.packageKey(caller.project, ask.package, field.key!)
        if (typeof bound === 'string') throw new Refused(bound)
        pool = bound.package
        fields.push({ ...field, key: bound.key })
      }
      ask = { ...ask, package: pool!, fields }
    }
    const results = await this.deps.ask(caller, ask)
    return outcomesText(results, ask.package !== undefined)
  }
}

/** The session of the server's address; `null` — not one Even Keel started. */
function callerOf(scope: TasksScope): SecretCaller | null {
  const chat = scope.chat ?? null
  if (scope.project === null || (scope.task === null && chat === null)) return null
  return { project: scope.project, task: chat === null ? scope.task : null, chat }
}

function askOf(args: Message): SecretCall {
  const text = (source: Message, field: string, required: boolean): string | undefined => {
    const value = source[field]
    if (value === undefined && !required) return undefined
    if (typeof value !== 'string' || value.trim() === '') throw new Refused(`${field} is required`)
    if (value.length > MAX_TEXT) throw new Refused(`${field} is longer than ${MAX_TEXT} characters`)
    return value.trim()
  }
  const mask = (source: Message): boolean => {
    if (source.mask === undefined) return true
    if (typeof source.mask !== 'boolean') throw new Refused('mask is true or false')
    return source.mask
  }
  const fieldOf = (source: Message): SecretField => {
    const name = text(source, 'name', true)!
    if (!NAME.test(name)) throw new Refused('name takes letters, digits, ".", "_" and "-", up to 64, e.g. photos-api-key')
    const label = text(source, 'label', false)
    const key = text(source, 'key', false)
    return { name, ...(label === undefined ? {} : { label }), mask: mask(source), ...(key === undefined ? {} : { key }) }
  }
  let fields: SecretField[]
  if (args.fields === undefined) fields = [fieldOf(args)]
  else {
    if (args.name !== undefined || args.key !== undefined || args.label !== undefined || args.mask !== undefined) throw new Refused('name, label, mask and key go either at the top or in each of fields, not both')
    if (!Array.isArray(args.fields) || args.fields.length === 0 || args.fields.length > MAX_FIELDS) throw new Refused(`fields is a list of 1 to ${MAX_FIELDS} secrets`)
    fields = args.fields.map((each) => {
      if (typeof each !== 'object' || each === null || Array.isArray(each)) throw new Refused('each of fields is an object with a name')
      return fieldOf(each as Message)
    })
    const names = fields.map((field) => field.name)
    if (new Set(names).size !== names.length) throw new Refused('the names of fields differ')
  }
  const pkg = text(args, 'package', false)
  if (fields.some((field) => (field.key === undefined) !== (pkg === undefined))) throw new Refused('package and key go together: a key for each secret when there is a package')
  for (const mark of ['new', 'replace']) if (args[mark] !== undefined && typeof args[mark] !== 'boolean') throw new Refused(`${mark} is true or false`)
  const again = args.replace === true ? 'replace' : args.new === true ? 'new' : undefined
  return { why: text(args, 'why', true)!, service: text(args, 'service', true)!, fields, ...(pkg === undefined ? {} : { package: pkg }), ...(again === undefined ? {} : { again }) }
}
