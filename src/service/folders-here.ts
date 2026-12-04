import { CLAUDE } from '../claude/name.js'
import type { CloudMark } from '../account/cloud-account.js'
import type { AccountHome } from '../account/homes.js'
import { keyPrint } from '../account/key-print.js'
import type { LongToken } from '../account/model.js'
import type { AccountIdentities } from '../limits/identity.js'
import type { FolderHere } from '../machine/account-here.js'

export interface FoldersHereContext {
  homes: {
    list(): AccountHome[]
    configFile(home: AccountHome): string
    apiKeyOf(home: AccountHome): string | null
    /** An OpenCode folder of no credential at all (`AccountHomes.free`, EKR-170). */
    free(home: AccountHome): boolean
    /** A Claude folder on a cloud and its account's mark (`AccountHomes.cloudMarkOf`, EKR-172). */
    cloudMarkOf(home: AccountHome): CloudMark | null
  }
  account: { shownEmailOf(key: string): string | null; longToken(key: string): LongToken | undefined }
}

/**
 * The account folders of this installation with whose account each is (BTN-1311): a Claude folder's full sign-in and the
 * account its long token was said to be of, any folder's e-mail as its sign-in last showed it, and with the hub's `salt`
 * the fingerprint of the key a folder other than the CLI's own holds (EKR-159); an OpenCode folder of no sign-in is free (EKR-170).
 */
export function foldersHere(ctx: FoldersHereContext, identities: AccountIdentities, salt?: string): FolderHere[] {
  return ctx.homes.list().map((home) => {
    const email = ctx.account.shownEmailOf(home.key)
    const key = salt === undefined || home.global ? null : ctx.homes.apiKeyOf(home)
    const print = key === null ? {} : { keyPrint: keyPrint(salt!, key) }
    if (home.agent !== CLAUDE) return { key: home.key, agent: home.agent, email, ...print, ...(ctx.homes.free(home) && { free: true as const }) }
    const token = ctx.account.longToken(home.key)
    const signed = token === undefined ? identities.of(ctx.homes.configFile(home)) : undefined
    const mark = ctx.homes.cloudMarkOf(home)
    return {
      key: home.key,
      agent: home.agent,
      email: signed?.email ?? token?.account?.email ?? email,
      ...(signed !== undefined && { signed: signed.account }),
      ...(token?.account !== undefined && { token: token.account.account }),
      ...print,
      ...(mark !== null && { cloud: mark.cloud }),
      ...(mark?.account !== undefined && { cloudAccount: mark.account }),
    }
  })
}
