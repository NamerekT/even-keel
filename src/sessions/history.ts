import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { SessionRecord } from '../state.js'
import { readCommandOutput } from './command-output.js'
import { blocksOf, imagesOf, parseEntry, type TranscriptImage } from './entry.js'
import { transcriptFolds as folds } from './fold-cache.js'
import { LinkedFold, withEarlier, type LinkedTranscript } from './lineage.js'
import { firstOfLines } from './lines.js'
import { expandPromptFile } from './prompt-file.js'
import { summaryFeed } from './took.js'
import { TranscriptFold, type Feed, type FeedExtras, type SubagentFeed, type TranscriptSummary } from './transcript.js'

const SESSION_ID = /^[0-9a-f][0-9a-f-]{7,63}$/i
/** Any agent's session id: Codex's are UUIDs as Claude's, OpenCode's `ses_<base62>`; anything else is refused. */
const ANY_SESSION_ID = /^[\w-]{1,128}$/
const HISTORY_FEED = 5_000

/** Picture reads in progress, by file, call and place: the page asks again before a read of a big file ends. */
const imageReads = new Map<string, Promise<TranscriptImage | undefined>>()

export async function readSessionRecord(projectsDir: string, sessionId: string): Promise<Omit<SessionRecord, 'agent'> | undefined> {
  const summary = await foldTranscript(projectsDir, sessionId, 'record', () => new TranscriptFold(HISTORY_FEED, false, expandPromptFile))
  if (summary === undefined) return undefined
  return {
    sessionId,
    startedAt: summary.firstActivityAt,
    lastActivityAt: summary.lastActivityAt,
    model: summary.model,
    effort: summary.effort ?? null,
    contextTokens: summary.contextTokens,
    contextWindow: summary.contextWindow,
    tokens: summary.tokens,
    stage: summary.stage,
    feed: summary.feed.slice(),
    workdir: summary.workdir,
    branch: summary.gitBranch,
    apiError: summary.apiError?.text ?? null,
    account: null,
  }
}

/**
 * Every prompt, text and tool call of the session, uncut, from line `after` on: lines are only ever appended. With
 * `extras.earlier` the lines of the sessions it is a copy of come first and count in `after`; the turn is its own.
 */
export async function readTranscript(projectsDir: string, sessionId: string, after = 0, extras: FeedExtras = {}): Promise<Feed | undefined> {
  const results = extras.results === true
  const file = await transcriptFile(projectsDir, sessionId)
  if (file === undefined) return undefined
  const own = await linkedOf(file, results)
  if (own === undefined) return undefined
  const lines = extras.earlier === true ? await withEarlier(own, (id) => linkedSession(projectsDir, id, results)) : own.transcript.feed
  const feed = summaryFeed({ ...own.transcript, feed: lines }, after)
  if (extras.subagents === true) feed.subagents = await readSubagents(join(dirname(file), basename(file, '.jsonl'), 'subagents'), results)
  return feed
}

const linkedOf = (file: string, results: boolean) => folds.summary(file, results ? 'feed+results' : 'feed', () => new LinkedFold(results))

async function linkedSession(projectsDir: string, sessionId: string, results = false): Promise<LinkedTranscript | undefined> {
  const file = await transcriptFile(projectsDir, sessionId)
  return file === undefined ? undefined : linkedOf(file, results)
}

const SUBAGENT_FILE = /^agent-([\w-]+)\.jsonl$/

/**
 * The subagents of a session (BTN-1879): the CLI writes each into `<session>/subagents/agent-<id>.jsonl` next to the
 * transcript, with `agent-<id>.meta.json` naming its kind, its description and the call that started it.
 */
async function readSubagents(dir: string, results: boolean): Promise<SubagentFeed[]> {
  const found: Array<SubagentFeed & { first: string }> = []
  for (const name of await readdir(dir).catch(() => [])) {
    const id = SUBAGENT_FILE.exec(name)?.[1]
    if (id === undefined) continue
    const fold = () => new TranscriptFold(Infinity, true, expandPromptFile, { results, sidechain: true, output: readCommandOutput })
    const summary = await folds.summary(join(dir, name), results ? 'sidechain+results' : 'sidechain', fold).catch(() => undefined)
    if (summary === undefined) continue
    const meta = await readFile(join(dir, `agent-${id}.meta.json`), 'utf8').then((raw) => JSON.parse(raw) as Record<string, unknown>, () => ({}) as Record<string, unknown>)
    const lines = summary.feed.slice()
    found.push({
      id,
      ...(typeof meta.agentType === 'string' ? { type: meta.agentType } : {}),
      ...(typeof meta.description === 'string' ? { description: meta.description } : {}),
      ...(typeof meta.toolUseId === 'string' ? { call: meta.toolUseId } : {}),
      lines,
      first: lines[0]?.at ?? '',
    })
  }
  return found.sort((a, b) => a.first.localeCompare(b.first)).map(({ first: _first, ...feed }) => feed)
}

/** The path of the session's transcript; `undefined` — the folder has none. */
export async function transcriptFile(projectsDir: string, sessionId: string): Promise<string | undefined> {
  if (!isClaudeId(sessionId)) return undefined
  for (const dir of await readdir(projectsDir).catch(() => [])) {
    const file = join(projectsDir, dir, `${sessionId}.jsonl`)
    if (await stat(file).then((info) => info.isFile(), () => false)) return file
  }
  return undefined
}

/**
 * Picture `index` of the result of call `tool`, as the transcript holds it, or the nearest of the sessions this one is a
 * copy of; `undefined` — there is no such picture.
 */
export async function readTranscriptImage(projectsDir: string, sessionId: string, tool: string, index: number): Promise<TranscriptImage | undefined> {
  const file = await transcriptFile(projectsDir, sessionId)
  if (file === undefined) return undefined
  const own = await imageIn(file, tool, index)
  if (own !== undefined) return own
  for (const id of [...((await linkedOf(file, false))?.ancestors ?? [])].reverse()) {
    const earlier = await transcriptFile(projectsDir, id).catch(() => undefined)
    const found = earlier === undefined ? undefined : await imageIn(earlier, tool, index).catch(() => undefined)
    if (found !== undefined) return found
  }
  return undefined
}

async function imageIn(file: string, tool: string, index: number): Promise<TranscriptImage | undefined> {
  const key = `${file}\0${tool}\0${index}`
  const known = imageReads.get(key)
  if (known !== undefined) return known
  const read = findImage(file, tool, index).finally(() => imageReads.delete(key))
  imageReads.set(key, read)
  return read
}

async function findImage(file: string, tool: string, index: number): Promise<TranscriptImage | undefined> {
  const mark = `"tool_use_id":${JSON.stringify(tool)}`
  const result = await firstOfLines(file, (line) =>
    line.includes(mark) ? blocksOf(parseEntry(line)?.message?.content).find((block) => block.type === 'tool_result' && block.tool_use_id === tool) : undefined,
  )
  return result === undefined ? undefined : imagesOf(result.content)[index]
}

async function foldTranscript(projectsDir: string, sessionId: string, kind: string, make: () => TranscriptFold): Promise<TranscriptSummary | undefined> {
  const file = await transcriptFile(projectsDir, sessionId)
  return file === undefined ? undefined : folds.summary(file, kind, make)
}

/** Whether the id can be a Claude session's; another agent's id is `false`, so the service asks the next account folder. */
function isClaudeId(sessionId: string): boolean {
  if (!ANY_SESSION_ID.test(sessionId)) throw new Error(`sessions: ${sessionId} is not a session id`)
  return SESSION_ID.test(sessionId)
}
