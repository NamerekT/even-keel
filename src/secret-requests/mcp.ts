import { englishOf, noticeOf } from '../notice/notice.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { ToolSpec } from '../taskmcp/tools.js'
import { outcomeText, SECRET_TOOL, type SecretOutcome } from './outcome.js'
import type { PackageKey } from './package-key.js'
import type { SecretAsk, SecretCaller } from './requests.js'

/** The server of the `secrets` plugin: its name in the plugin's `.mcp.json`. */
export const SECRETS_SERVER = 'secrets'
/** The gateway's path of the server: a package route whose entry is a local address with this path. */
export const SECRETS_PATH = '/secrets'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_TEXT = 500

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
  ask(caller: SecretCaller, ask: SecretAsk): Promise<SecretOutcome>
  /** The package key a request names, as `packageKeyOf` checks it; a string — why it is refused. Absent — none checked. */
  packageKey?(project: string, pkg: string, key: string): PackageKey | string
}

type Message = Record<string, unknown>

class Refused extends Error {}

const TOOL: ToolSpec = {
  name: SECRET_TOOL,
  description:
    "Asks the user for a secret (an API key, a password, a code) without it passing through you: the user types it on Even Keel's page and Even Keel keeps it. " +
    'Never ask for a secret in chat. The call waits for the answer up to 5 minutes; "still waiting" means call it again with the same name. ' +
    "You get only whether it was given or declined, never the value; a given secret that is not a package's key goes into a shell command as {{secret:<name>}} through node \"$EVEN_KEEL_EXEC\" exec -- <command>.",
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'short name of the secret: letters, digits, ".", "_" and "-", e.g. photos-api-key' },
      why: { type: 'string', description: 'what you need it for, one sentence the user reads' },
      service: { type: 'string', description: 'the site or service it is for, e.g. mail.example.com' },
      package: {
        type: 'string',
        description:
          "an Even Keel package, on in this project, whose MCP server takes the secret as a key; with key. Its server gets the value behind Even Keel's gateway, for every session of the project, while the secret is kept; you never see it",
      },
      key: { type: 'string', description: "the key (variable) of the package's server it is for, e.g. PHOTOS_API_KEY; with package" },
    },
    required: ['name', 'why', 'service'],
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
      case 'initialize':
        return result({
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'even-keel-secrets', version: this.version },
        })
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
    const chat = scope.chat ?? null
    if (scope.project === null || (scope.task === null && chat === null)) {
      throw new Refused('Even Keel cannot tell which session asks: only a session Even Keel started (a chain task or a project chat) can request a secret.')
    }
    let ask = askOf(args)
    if (ask.package !== undefined && this.deps.packageKey !== undefined) {
      const bound = this.deps.packageKey(scope.project, ask.package, ask.key!)
      if (typeof bound === 'string') throw new Refused(bound)
      ask = { ...ask, ...bound }
    }
    const outcome = await this.deps.ask({ project: scope.project, task: chat === null ? scope.task : null, chat }, ask)
    return outcomeText(ask.name, outcome, ask.package !== undefined)
  }
}

function askOf(args: Message): SecretAsk {
  const text = (field: string, required: boolean): string | undefined => {
    const value = args[field]
    if (value === undefined && !required) return undefined
    if (typeof value !== 'string' || value.trim() === '') throw new Refused(`${field} is required`)
    if (value.length > MAX_TEXT) throw new Refused(`${field} is longer than ${MAX_TEXT} characters`)
    return value.trim()
  }
  const name = text('name', true)!
  if (!NAME.test(name)) throw new Refused('name takes letters, digits, ".", "_" and "-", up to 64, e.g. photos-api-key')
  const pkg = text('package', false)
  const key = text('key', false)
  if ((pkg === undefined) !== (key === undefined)) throw new Refused('package and key go together')
  return { name, why: text('why', true)!, service: text('service', true)!, ...(pkg === undefined ? {} : { package: pkg, key: key! }) }
}
