import { fail, noticeOf } from '../notice/notice.js'
import { getJson, getText, post } from './http.js'
import { isFinished, withEvent, type CiJob, type CiRun, type CiSource, type RunStatus } from './model.js'

export interface ForgejoSettings {
  web: string
  owner: string
  repo: string
  token: string
}

interface ForgejoRun {
  id: number
  index_in_repo: number
  title: string
  workflow_id: string
  event?: string
  commit_sha: string
  status: string
  created: string
  started: string
  stopped: string
  html_url: string
}

interface ForgejoJob {
  id: number
  name: string
  status: string
  task_id: number
}

interface ForgejoTask {
  id: number
  run_started_at: string
  updated_at: string
}

const TITLE = 'Forgejo'
// The latest tasks of the repository, enough to cover the jobs of a recent run.
const TASKS = 50

const STATUSES: Record<string, RunStatus> = {
  running: 'running',
  success: 'success',
  failure: 'failure',
  cancelled: 'cancelled',
  skipped: 'skipped',
}

const statusOf = (status: string): RunStatus => STATUSES[status] ?? 'queued'

/** Forgejo writes an unset time as the zero time of Go or of Unix. */
const timeOf = (value: string | undefined): string | null => (value === undefined || value === '' || Date.parse(value) <= 0 ? null : value)

// The API of Forgejo 16 gives runs, their jobs and a job's log, but no steps: those stay on the run's page. A job's times
// come from its task. `limit` without `page` is ignored and the whole history comes back, so `page` always goes.
export function forgejoSource(settings: ForgejoSettings, timeoutMs: number, fetchImpl: typeof fetch = fetch): CiSource {
  const base = `${settings.web}/api/v1/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}`
  const get = <T>(path: string) => getJson<T>(TITLE, `${base}${path}`, `token ${settings.token}`, timeoutMs, fetchImpl)

  /**
   * A repository with Actions turned off answers its runs with 404, as one the token does not see: only a 404 asks the
   * repository itself, and its `has_actions: false` makes it `ci.actionsOff` (BTN-1500). Anything else keeps the 404.
   */
  const whyMissing = async (error: unknown): Promise<unknown> => {
    const told = noticeOf(error)
    if (told.code !== 'ci.http' || (told.params as { status: number }).status !== 404) return error
    try {
      const repository = await get<{ has_actions?: boolean }>('')
      return repository.has_actions === false ? fail('ci.actionsOff', { ci: TITLE }) : error
    } catch {
      return error
    }
  }

  return {
    async runs(limit, branch) {
      const filter = branch === undefined ? '' : `&ref=${encodeURIComponent(`refs/heads/${branch}`)}`
      const { workflow_runs: runs } = await get<{ workflow_runs: ForgejoRun[] | null }>(`/actions/runs?page=1&limit=${limit}${filter}`).catch(async (error: unknown) => {
        throw await whyMissing(error)
      })
      return (runs ?? []).map(
        (run): CiRun => ({
          id: run.id,
          number: run.index_in_repo,
          title: run.title,
          workflow: run.workflow_id,
          commit: run.commit_sha,
          status: statusOf(run.status),
          ...withEvent(run.event),
          createdAt: run.created,
          startedAt: timeOf(run.started),
          stoppedAt: timeOf(run.stopped),
          url: run.html_url,
        }),
      )
    },

    async jobs(run) {
      const [jobs, tasks] = await Promise.all([
        get<ForgejoJob[] | null>(`/actions/runs/${run.id}/jobs`),
        get<{ workflow_runs: ForgejoTask[] | null }>(`/actions/tasks?page=1&limit=${TASKS}`),
      ])
      const byId = new Map((tasks.workflow_runs ?? []).map((task) => [task.id, task]))
      return (jobs ?? []).map((job): CiJob => {
        const status = statusOf(job.status)
        const task = job.task_id > 0 ? byId.get(job.task_id) : undefined
        return {
          id: job.id,
          name: job.name,
          status,
          startedAt: timeOf(task?.run_started_at),
          stoppedAt: isFinished(status) ? timeOf(task?.updated_at) : null,
          steps: null,
        }
      })
    },

    // The web path of a job's log does not take a token (404); the API one gives the plain text.
    log(job) {
      return getText(TITLE, `${base}/actions/jobs/${job.id}/logs`, `token ${settings.token}`, timeoutMs, fetchImpl)
    },

    dispatch(workflow, ref) {
      return post(TITLE, `${base}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, `token ${settings.token}`, timeoutMs, fetchImpl, 'ci.dispatchDenied', { ref })
    },
  }
}
