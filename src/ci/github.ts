import { getJson, getText, post } from './http.js'
import { withEvent, type CiJob, type CiRun, type CiSource, type CiStep, type RunStatus } from './model.js'

export interface GithubActionsSettings {
  owner: string
  repo: string
  token: string
}

interface GithubRun {
  id: number
  name: string
  display_title: string
  event?: string
  head_sha: string
  status: string
  conclusion: string | null
  run_number: number
  created_at: string
  run_started_at: string | null
  updated_at: string
  html_url: string
}

interface GithubStep {
  name: string
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
}

interface GithubJob extends GithubStep {
  id: number
  created_at?: string
  runner_name?: string | null
  steps?: GithubStep[]
}

// Only `queued` is a job waiting for a runner; `waiting` and `pending` wait for an approval or a concurrency group.
const waitingOf = (job: GithubJob): Pick<CiJob, 'waitingSince'> => (job.status === 'queued' && job.created_at !== undefined ? { waitingSince: job.created_at } : {})

// A job no hosted runner took for ~15 minutes GitHub cancels ("not acquired by Runner"), and then fails the whole run.
const notTaken = (job: GithubJob): boolean => job.conclusion === 'cancelled' && !job.runner_name && (job.steps ?? []).length === 0

const TITLE = 'GitHub Actions'
const API = 'https://api.github.com'

const CONCLUSIONS: Record<string, RunStatus> = {
  success: 'success',
  neutral: 'success',
  cancelled: 'cancelled',
  stale: 'cancelled',
  skipped: 'skipped',
}

function statusOf(status: string, conclusion: string | null): RunStatus {
  if (status === 'in_progress') return 'running'
  if (status !== 'completed') return 'queued'
  return CONCLUSIONS[conclusion ?? ''] ?? 'failure'
}

function stepOf(step: GithubStep): CiStep {
  return { name: step.name, status: statusOf(step.status, step.conclusion), startedAt: step.started_at, stoppedAt: step.completed_at }
}

export function githubActionsSource(settings: GithubActionsSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch): CiSource {
  const base = `${API}/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}`
  const get = <T>(path: string) => getJson<T>(TITLE, `${base}${path}`, `Bearer ${settings.token}`, timeoutMs, fetchImpl)

  return {
    async runs(limit, branch) {
      const filter = branch === undefined ? '' : `&branch=${encodeURIComponent(branch)}`
      const { workflow_runs: runs } = await get<{ workflow_runs: GithubRun[] }>(`/actions/runs?per_page=${limit}${filter}`)
      return runs.map((run): CiRun => {
        const status = statusOf(run.status, run.conclusion)
        // GitHub sets `run_started_at` at creation, before a runner takes the run.
        return {
          id: run.id,
          number: run.run_number,
          title: run.display_title,
          workflow: run.name,
          commit: run.head_sha,
          status,
          ...withEvent(run.event),
          createdAt: run.created_at,
          startedAt: status === 'queued' ? null : run.run_started_at,
          stoppedAt: run.status === 'completed' ? run.updated_at : null,
          url: run.html_url,
        }
      })
    },

    async jobs(run) {
      const { jobs } = await get<{ jobs: GithubJob[] }>(`/actions/runs/${run.id}/jobs?per_page=100`)
      return jobs.map((job): CiJob => ({ id: job.id, ...stepOf(job), steps: (job.steps ?? []).map(stepOf), ...(notTaken(job) ? { notTaken: true } : {}), ...waitingOf(job) }))
    },

    log(job) {
      return getText(TITLE, `${base}/actions/jobs/${job.id}/logs`, `Bearer ${settings.token}`, timeoutMs, fetchImpl, 'application/vnd.github+json')
    },

    // Needs `actions: write` of the token; the run keeps its id, its attempt grows.
    rerun(run) {
      return post(TITLE, `${base}/actions/runs/${run.id}/rerun-failed-jobs`, `Bearer ${settings.token}`, timeoutMs, fetchImpl, 'ci.rerunDenied')
    },

    dispatch(workflow, ref) {
      return post(TITLE, `${base}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, `Bearer ${settings.token}`, timeoutMs, fetchImpl, 'ci.dispatchDenied', { ref })
    },
  }
}
