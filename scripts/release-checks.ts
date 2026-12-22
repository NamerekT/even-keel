import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/**
 * Whether the checks too slow for every push let a commit out (docs/releases.md, "A release", step 3): the real CLIs,
 * the tracker contract, macOS and the Huly contract must be green on the released commit itself, whatever its branch.
 * The nights on `dev` do not count: they check the next version.
 *
 * usage: npm run release-checks [-- [--start] [commit]]
 *   without --start: a line a check for the commit (HEAD by default), exit 1 unless all are green (publish.yml)
 *   --start: starts what HEAD lacks on its branch; the Huly contract goes last and is waited for
 * Needs gh signed in, or GH_TOKEN with `actions: read`.
 */
const REPO = process.env.GITHUB_REPOSITORY ?? 'NamerekT/even-keel'
const START = 'npm run release-checks -- --start'

export interface Run {
  id: number
  event: string
  status: string
  conclusion: string | null
  display_title: string
  html_url: string
  /** Of the last attempt: a re-run moves it. */
  run_started_at: string
}

export interface Job {
  conclusion: string | null
  steps?: { name: string, conclusion: string | null }[]
}

export interface Check {
  name: string
  file: string
}

/** `stuck` — not green, yet no job failed: GitHub had no runner for it, or it was cancelled. */
export type State = { kind: 'missing' } | { kind: 'green' | 'running' | 'stuck' | 'red', run: Run }

/** One workflow runs both contracts; its runs differ by the title (trackers-e2e.yml, `run-name`). */
const HULY = 'Huly contract'

export const CHECKS: Check[] = [
  { name: 'Real CLIs', file: 'cli-e2e.yml' },
  { name: 'Tracker contract', file: 'trackers-e2e.yml' },
  { name: 'macOS', file: 'macos.yml' },
  { name: HULY, file: 'trackers-e2e.yml' },
]

/** A push of Markdown alone, or of a commit already green, ends green with its tests skipped. */
const tested = (jobs: Job[]): boolean =>
  jobs.some((job) => job.steps?.some((step) => step.name === 'Run npm ci' && step.conclusion === 'success'))

export async function stateOf(check: Check, runs: Run[], jobsOf: (run: Run) => Promise<Job[]>): Promise<State> {
  const own = runs
    .filter((run) => run.event === 'push' || run.event === 'workflow_dispatch')
    .filter((run) => (run.display_title === HULY) === (check.name === HULY))
    .sort((a, b) => b.run_started_at.localeCompare(a.run_started_at))
  for (const run of own) {
    if (run.status !== 'completed') return { kind: 'running', run }
    if (run.conclusion === 'success') {
      if (run.event === 'push' && !tested(await jobsOf(run))) continue
      return { kind: 'green', run }
    }
    const harmless = ['success', 'skipped', 'cancelled']
    const failed = (await jobsOf(run)).some((job) => !harmless.includes(job.conclusion ?? ''))
    return { kind: failed ? 'red' : 'stuck', run }
  }
  return { kind: 'missing' }
}

/** The command that gives the check a run on the branch; none when there is nothing to start. */
export function startOf(check: Check, state: State, branch: string): string[] | undefined {
  if (state.kind !== 'missing' && state.kind !== 'stuck') return undefined
  // Its stand is down again after a cut-off run, so a re-run alone would find no Huly.
  if (check.name === HULY) return ['sh', 'scripts/huly-contract.sh', branch]
  if (state.kind === 'stuck') return ['gh', 'run', 'rerun', String(state.run.id), '--failed']
  return ['gh', 'workflow', 'run', check.file, '--ref', branch]
}

export function lineOf(check: Check, state: State): string {
  if (state.kind === 'missing') return `${check.name}: no run on this commit — start it: ${START}`
  const { html_url: url, id } = state.run
  if (state.kind === 'green') return `${check.name}: green, ${url}`
  if (state.kind === 'running') return `${check.name}: not over yet, ${url} — wait for it`
  if (state.kind === 'stuck') return `${check.name}: cut off with no failed job, ${url} — run the rest: ${START}`
  const again = check.name === HULY ? 'sh scripts/huly-contract.sh' : `gh run rerun ${id} --failed`
  return `${check.name}: red, ${url} — fix it on this branch, or if the code is not to blame: ${again}`
}

const said = (command: string, args: string[]): string =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const api = <T>(path: string): T => JSON.parse(said('gh', ['api', `repos/${REPO}/${path}`])) as T
const jobsOf = async (run: Run): Promise<Job[]> => api<{ jobs: Job[] }>(`actions/runs/${run.id}/jobs?per_page=100`).jobs

async function main(args: string[]): Promise<void> {
  const start = args.includes('--start')
  const named = args.find((arg) => !arg.startsWith('--'))
  if (start && named) throw new Error('--start works on the checked-out branch and takes no commit')
  const commit = said('git', ['rev-parse', '--verify', `${named ?? 'HEAD'}^{commit}`])
  const branch = start ? said('git', ['symbolic-ref', '--short', 'HEAD']) : ''
  if (start && !said('git', ['ls-remote', 'origin', `refs/heads/${branch}`]).startsWith(commit)) {
    throw new Error(`origin's ${branch} is not at ${commit.slice(0, 9)}: git sync first`)
  }
  console.log(`${commit.slice(0, 9)}:`)
  for (const check of CHECKS) {
    const { workflow_runs: runs } = api<{ workflow_runs: Run[] }>(`actions/workflows/${check.file}/runs?head_sha=${commit}&per_page=100`)
    const state = await stateOf(check, runs, jobsOf)
    const command = start ? startOf(check, state, branch) : undefined
    if (command) {
      console.log(`${check.name}: ${command.join(' ')}`)
      execFileSync(command[0]!, command.slice(1), { stdio: 'inherit' })
      continue
    }
    console.log(lineOf(check, state))
    if (!start && state.kind !== 'green') process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`release-checks: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
