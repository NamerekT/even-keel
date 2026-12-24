import { BASE } from './base-sql.js'
import type { StatsFilter } from './model.js'

type Row = Record<string, unknown>

export interface UsualDb {
  base(sql: string, filter: StatsFilter, extra: unknown[]): Promise<Row[]>
}

/** Tally keeps the first 300 characters of a command (`step_runs.command`): a longer one is matched by them. */
export const COMMAND_LIMIT = 300
/** Fewer past runs of a command than this give no "usually". */
const MIN_RUNS = 3

/** Every project, the tests' too: the feed of a test project's session asks of its own project. */
const FILTER: StatsFilter = { scope: 'all', account: null, tz: 'UTC', includeTests: true }

// $8 the project key, $9 the session left out. A run belongs to the project of the message that launched it, as on
// /stats. A killed run says nothing of how long the command takes; one in the background does only when the CLI's notice
// ended it, else its end is a poll or a guess (BTN-2417). The time zone ($3) is named only so that every parameter has a
// type.
const USUAL = `${BASE}
select r.command, percentile_cont(0.5) within group (order by r.seconds) as seconds
from step_runs_x r
join tool_calls tc on tc.tool_use_id = r.tool_use_id
join base b on b.message_id = tc.message_id
where b.project = $8::text and r.session_id <> $9::text and $3::text is not null
  and (r.mode = 'foreground' or r.end_by = 'notification') and r.outcome is distinct from 'killed'
group by r.command
having count(*) >= ${MIN_RUNS}`

/**
 * The median seconds of each command the project's past sessions ran, `session` left out, by the command's first
 * `COMMAND_LIMIT` characters (BTN-1303). Only Claude's transcripts give Tally its runs.
 */
export async function readUsual(db: UsualDb, project: string, session: string): Promise<Map<string, number>> {
  const rows = await db.base(USUAL, FILTER, [project, session])
  return new Map(rows.map((row) => [String(row.command), Number(row.seconds)]))
}

/** The commands of `asked` that `usual` knows, each by its whole text. */
export function usualOf(usual: Map<string, number>, asked: string[]): Record<string, number> {
  const known: Record<string, number> = {}
  for (const command of asked) {
    const seconds = usual.get(command.slice(0, COMMAND_LIMIT))
    if (seconds !== undefined && Number.isFinite(seconds)) known[command] = seconds
  }
  return known
}
