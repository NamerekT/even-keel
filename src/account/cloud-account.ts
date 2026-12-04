import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Cloud, CloudSummary } from './cloud.js'

/**
 * Whose a cloud folder is across the hub and its machines (EKR-172, `docs/machines/pool.md`): the non-secret part of
 * the connection, since the credentials of one account rightly differ from machine to machine. `account` is
 * `bedrock:<AWS account id>:<region>`, `vertex:<project id>:<region>` or `foundry:<resource name>`; absent when it could
 * not be read (STS closed, no AWS CLI, a short-term Bedrock key), and then only a link by hand ties the folder.
 */
export interface CloudMark {
  cloud: Cloud
  account?: string
}

/** The region the CLI falls back to with none set, as in 2.1.319. */
const BEDROCK_REGION = 'us-east-1'
const VERTEX_REGION = 'us-east5'

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

export interface CloudMarkSources {
  /** The service's own environment, under the folder's `env` in a session. */
  serviceEnv: NodeJS.ProcessEnv
  /** The AWS account the folder's Bedrock credentials are of, asked in `region`; null — not known (yet). */
  bedrockAccount(env: Record<string, unknown>, region: string): string | null
  /** The region of the AWS profile in `~/.aws`; null — the profile has none. */
  profileRegion(profile: string): string | null
}

/** The mark of a folder whose `settings.json` `env` connects to `summary`'s cloud. */
export function cloudMarkOf(summary: CloudSummary, env: Record<string, unknown>, sources: CloudMarkSources): CloudMark {
  const variable = (name: string) => text(env[name]) ?? text(sources.serviceEnv[name])
  const mark = (...parts: Array<string | undefined>): CloudMark =>
    parts.every((part) => part !== undefined) ? { cloud: summary.cloud, account: [summary.cloud, ...parts].join(':') } : { cloud: summary.cloud }
  if (summary.cloud === 'vertex') return mark(variable('ANTHROPIC_VERTEX_PROJECT_ID'), variable('CLOUD_ML_REGION') ?? VERTEX_REGION)
  if (summary.cloud === 'foundry') {
    const resource = text(env.ANTHROPIC_FOUNDRY_BASE_URL) !== undefined ? summary.resource?.split('.')[0] : variable('ANTHROPIC_FOUNDRY_RESOURCE')
    return mark(resource?.toLowerCase())
  }
  // The CLI's order: AWS_REGION, AWS_DEFAULT_REGION, the profile's region, us-east-1.
  const profile = variable('AWS_PROFILE') ?? 'default'
  const region = variable('AWS_REGION') ?? variable('AWS_DEFAULT_REGION') ?? sources.profileRegion(profile) ?? BEDROCK_REGION
  return mark(sources.bedrockAccount(env, region) ?? undefined, region)
}

/**
 * The AWS account of a long-term Bedrock API key: `ABSK` and the base64 of `BedrockAPIKey-…-at-<account id>:<secret>`,
 * the IAM service-specific credential's user name and secret. Null for any other key: a short-term one is a presigned
 * URL STS does not take either.
 */
export function bedrockKeyAccount(key: string): string | null {
  const given = key.trim()
  if (!given.startsWith('ABSK')) return null
  const decoded = Buffer.from(given.slice(4), 'base64').toString('utf8')
  return /^[^:]*-at-(\d{12}):/.exec(decoded)?.[1] ?? null
}

/** The variables of a folder's `env` the AWS credential chain reads; their change is a new read. */
const AWS_CREDENTIALS = ['AWS_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN'] as const
/** An account read is asked again after this, a failed one sooner: a profile may be pointed at another account. */
const KEEP_MS = 6 * 60 * 60_000
const RETRY_MS = 60 * 60_000

export type AskAccount = (env: NodeJS.ProcessEnv) => Promise<string | null>

/**
 * The AWS account of each Bedrock folder's credentials, read in the background (`foldersHere` is synchronous): `of`
 * answers what is known and starts a read when there is none or it is old. A long-term API key tells its account
 * itself; the other ways ask STS `GetCallerIdentity` through the AWS CLI, which follows profiles, SSO and the
 * service's own environment as the Claude CLI does. Kept in memory only, by a hash of the credentials.
 */
export class BedrockAccounts {
  private readonly known = new Map<string, { account: string | null; at: number }>()
  private readonly asking = new Set<string>()

  constructor(
    private readonly serviceEnv: NodeJS.ProcessEnv,
    private readonly ask: AskAccount = askSts,
    private readonly now: () => number = Date.now,
  ) {}

  /** `region` goes to STS too: the AWS CLI v2 has no global default for it. */
  of(env: Record<string, unknown>, region: string): string | null {
    const key = text(env.AWS_BEARER_TOKEN_BEDROCK)
    if (key !== undefined) return bedrockKeyAccount(key)
    const own: Record<string, string> = { AWS_REGION: region }
    for (const name of AWS_CREDENTIALS) {
      const value = text(env[name])
      if (value !== undefined) own[name] = value
    }
    const id = createHash('sha256').update(JSON.stringify(own)).digest('base64url')
    const known = this.known.get(id)
    const age = known === undefined ? Infinity : this.now() - known.at
    if (!this.asking.has(id) && age > (known?.account === null ? RETRY_MS : KEEP_MS)) {
      this.asking.add(id)
      void this.ask({ ...this.serviceEnv, ...own, AWS_PAGER: '' })
        .catch(() => null)
        .then((account) => {
          // A read that failed keeps the account read before: STS may be closed for a moment.
          this.known.set(id, { account: account ?? known?.account ?? null, at: this.now() })
          this.asking.delete(id)
        })
    }
    return known?.account ?? null
  }
}

/** `aws sts get-caller-identity`: the account id, or null when the CLI is missing, refused or answered no account. */
function askSts(env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'], { env, timeout: 20_000, windowsHide: true }, (error, stdout) => {
      const account = String(stdout).trim()
      resolve(error === null && /^\d{12}$/.test(account) ? account : null)
    })
  })
}
