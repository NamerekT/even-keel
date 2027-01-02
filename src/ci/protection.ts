import { matchesGlob } from 'node:path'
import type { CiTarget } from './remote.js'
import type { RemoteProtection } from './protection-model.js'

/** Only reads the server; a failure or an inaccessible API never becomes a claim that a branch is protected. */
export async function branchProtection(target: CiTarget, branch: string, token: string | null, fetcher: typeof fetch = fetch): Promise<RemoteProtection> {
  const { web, owner, repo, kind, remote } = target
  const repository = `${web}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const base: RemoteProtection = { remote, branch, status: 'unknown', bypass: false, url: kind === 'gitlab' ? `${repository}/-/settings/repository` : `${repository}/settings/${kind === 'github' ? 'rules' : 'branches'}` }
  const get = async (url: string) => {
    const result = await fetcher(url, { headers: { accept: 'application/json', 'user-agent': 'even-keel', ...(token === null ? {} : { authorization: `${kind === 'forgejo' ? 'token' : 'Bearer'} ${token}` }) }, signal: AbortSignal.timeout(10_000), redirect: 'error' })
    if (result.ok) return { status: result.status, value: await result.json() as Record<string, any>, message: null }
    const body = await result.json().catch(() => null) as Record<string, unknown> | null
    return { status: result.status, value: null, message: typeof body?.message === 'string' ? body.message : null }
  }
  // GitHub's refusal of branch protection and rulesets for a private repository on the free plan.
  const planRefused = (answer: { status: number; message: string | null }) => answer.status === 403 && answer.message !== null && /upgrade to github pro|make this repository public/i.test(answer.message)
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  try {
    if (kind === 'github') {
      const root = `https://api.github.com${path}`
      const [classic, current, rules] = await Promise.all([
        get(`${root}/branches/${encodeURIComponent(branch)}/protection`),
        get(`${root}/branches/${encodeURIComponent(branch)}`),
        get(`${root}/rules/branches/${encodeURIComponent(branch)}?per_page=100`),
      ])
      const types = Array.isArray(rules.value) ? new Set(rules.value.map(rule => rule.type)) : new Set()
      const force = types.has('non_fast_forward') || classic.value?.allow_force_pushes?.enabled === false || classic.value?.lock_branch?.enabled === true
      const deletion = types.has('deletion') || classic.value?.allow_deletions?.enabled === false || classic.value?.lock_branch?.enabled === true
      if (force && deletion) {
        const ids = new Set(Array.isArray(rules.value) ? rules.value.map(rule => rule.ruleset_id) : [])
        const bypasses = await Promise.all([...ids].map(async id => {
          if (!Number.isSafeInteger(id) || id <= 0) return true
          try {
            const detail = await get(`${root}/rulesets/${id}`)
            return !Array.isArray(detail.value?.bypass_actors) || detail.value.bypass_actors.length > 0
          } catch { return true }
        }))
        return { ...base, status: 'protected', bypass: bypasses.some(Boolean) || (classic.status === 200 && classic.value?.enforce_admins?.enabled !== true) }
      }
      if (current.value?.protected === false && rules.status === 200) return { ...base, status: 'unprotected' }
      if (classic.status === 200 && rules.status === 200) return { ...base, status: 'unprotected' }
      if (current.value?.protected === false && planRefused(classic) && planRefused(rules)) return { ...base, status: 'unavailable' }
      return base
    }
    if (kind !== 'forgejo' || token === null) return base
    const rules: Record<string, any>[] = []
    for (let page = 1; page <= 20; page++) {
      const answer = await get(`${web}/api/v1${path}/branch_protections?limit=50&page=${page}`)
      if (answer.status !== 200 || !Array.isArray(answer.value)) return base
      rules.push(...answer.value)
      if (answer.value.length < 50) break
      if (page === 20) return base
    }
    const name = (rule: Record<string, any>) => rule.rule_name ?? rule.branch_name
    const exact = rules.filter(rule => name(rule) === branch)
    const matching = exact.length > 0 ? exact : rules.filter(rule => typeof name(rule) === 'string' && matchesGlob(branch, name(rule)))
    if (matching.length === 0) return { ...base, status: 'unprotected' }
    const verdicts = new Set(matching.map(rule => {
      // Gitea 29 can allow deleting a protected branch; without the switch the server forbids it.
      if (rule.enable_force_push === true || rule.enable_deletion === true) return 'unprotected'
      if (rule.enable_force_push === false) return 'protected'
      // Older Forgejo APIs have no force-push switch: a branch rule always forbids it.
      return !Object.hasOwn(rule, 'enable_force_push') && typeof rule.enable_push === 'boolean' ? 'protected' : 'unknown'
    }))
    // Gitea 1.23+ has no `apply_to_admins`: its force-push switch, which Forgejo has not, binds administrators too.
    const bypass = matching.some(rule => rule.enable_force_push_allowlist === true
      || (Object.hasOwn(rule, 'apply_to_admins') ? rule.apply_to_admins !== true : typeof rule.enable_force_push !== 'boolean'))
    return { ...base, status: verdicts.size === 1 ? [...verdicts][0]! : 'unknown', bypass }
  } catch { return base }
}
