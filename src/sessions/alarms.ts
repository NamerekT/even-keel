import { cronNext } from './cron.js'

/** A turn a Claude session set for itself (BTN-2462): `CronCreate` or `ScheduleWakeup`. */
export interface Alarm {
  /** `cron` outlives a restart of the session's process by `--resume`, `wakeup` does not. */
  tool: 'cron' | 'wakeup'
  setAt: string
  /** When it is due next, by the transcript's last line. */
  at: string
  recurring?: true
}

interface Cron {
  setAt: number
  at: number
  /** Of a recurring one. */
  cron?: string
}

type Call = { tool: 'create'; cron: string | undefined; recurring: boolean } | { tool: 'delete'; id: string } | { tool: 'wakeup'; stop: boolean }

/** A one-shot may fire this much early, and the CLI looks at its schedule only between turns. */
const FIRE_SLACK_MS = 2 * 60_000

/**
 * The alarms a Claude transcript has set and not used up (BTN-2462, CLI 2.1.358). The time is in the call's
 * `toolUseResult`: `nextFireAt` with an `id` of `CronCreate`, `scheduledFor` of `ScheduleWakeup`, which holds one alarm
 * at a time. Pure, the page imports it.
 */
export class Alarms {
  private readonly calls = new Map<string, Call>()
  private readonly crons = new Map<string, Cron>()
  private wakeup: Cron | null = null
  /** What the alarms say when they go off: a prompt of theirs is no word of the user's. */
  private readonly prompts = new Set<string>()

  called(id: string, name: string, input: Record<string, unknown>): void {
    if (name === 'CronCreate') this.calls.set(id, { tool: 'create', cron: typeof input.cron === 'string' ? input.cron : undefined, recurring: input.recurring !== false })
    else if (name === 'CronDelete') this.calls.set(id, { tool: 'delete', id: String(input.id) })
    else if (name === 'ScheduleWakeup') this.calls.set(id, { tool: 'wakeup', stop: input.stop === true })
    else return
    if (typeof input.prompt === 'string' && input.prompt.trim() !== '') this.prompts.add(input.prompt.trim())
  }

  answered(id: string, result: unknown, failed: boolean, at: string | undefined): void {
    const call = this.calls.get(id)
    if (call === undefined) return
    this.calls.delete(id)
    if (failed) return
    const facts = (typeof result === 'object' && result !== null ? result : {}) as Record<string, unknown>
    const setAt = Date.parse(at ?? '')
    if (call.tool === 'delete') this.crons.delete(call.id)
    else if (call.tool === 'wakeup') {
      const due = facts.scheduledFor
      if (call.stop || facts.stopped === true) this.wakeup = null
      else if (typeof due === 'number' && due > 0) this.wakeup = { setAt, at: due }
    } else if (typeof facts.id === 'string' && typeof facts.nextFireAt === 'number') {
      const recurring = typeof facts.recurring === 'boolean' ? facts.recurring : call.recurring
      this.crons.set(facts.id, { setAt, at: facts.nextFireAt, ...(recurring && { cron: call.cron ?? '' }) })
    }
  }

  /** The CLI's `scheduled_task_fire` line. */
  fired(id: unknown, at: string | undefined): void {
    const cron = typeof id === 'string' ? this.crons.get(id) : undefined
    if (cron !== undefined) {
      if (cron.cron === undefined) this.crons.delete(id as string)
    } else if (this.wakeup !== null && this.wakeup.at <= Date.parse(at ?? '') + FIRE_SLACK_MS) this.wakeup = null
  }

  /** Whether a prompt is one an alarm was set with. */
  says(prompt: string): boolean {
    return this.prompts.has(prompt.trim())
  }

  /** The alarms still ahead of `last`, the transcript's last line, the nearest first. */
  list(last: string | null): Alarm[] {
    const after = last === null ? 0 : Date.parse(last)
    const alarms: Alarm[] = []
    const add = (tool: Alarm['tool'], alarm: Cron) => {
      const at = dueAfter(alarm, after)
      if (at !== null && Number.isFinite(alarm.setAt)) {
        alarms.push({ tool, setAt: new Date(alarm.setAt).toISOString(), at: new Date(at).toISOString(), ...(alarm.cron !== undefined && { recurring: true as const }) })
      }
    }
    for (const cron of this.crons.values()) add('cron', cron)
    if (this.wakeup !== null) add('wakeup', this.wakeup)
    return alarms.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  }
}

/** The CLI runs a recurring task late, or a little early, by the same time on each run: the first run tells by how much. */
function dueAfter({ setAt, at, cron }: Cron, after: number): number | null {
  if (at > after) return at
  if (cron === undefined) return null
  const first = cronNext(cron, setAt)
  if (first === null) return null
  const shift = at - first
  const next = cronNext(cron, after - shift)
  return next === null ? null : next + shift
}
