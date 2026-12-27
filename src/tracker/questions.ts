import { isCopy } from '../intake/model.js'
import type { Language } from '../language.js'
import { englishOf, noticeOf } from '../notice/notice.js'
import { expiredComment, questionComment, trackerAnswers, type Ask, type AskAnswers } from '../sessions/ask.js'
import type { InboxFile } from '../sessions/inbox.js'
import type { Tracker, TrackerComment } from './source.js'

/** A question Even Keel put to the user in the tracker: the comment it posted for an `Ask` of a session. */
export interface PostedQuestion {
  task: string
  sessionId: string
  ask: string
  comment: string
  /** The reply was passed on or refused for good; the comment is not read again. */
  done?: boolean
}

/** A live session of a chain task and the question it waits on, if any. */
export interface AskingSession {
  project: string
  task: string
  sessionId: string
  ask: Ask | null
  /** The task is the current one of its chain: only then is its question posted and the replies read. */
  current: boolean
  /** The calls whose approval the CLI stopped waiting for, by the transcript (`expiredApprovals`, EKR-140). */
  expired?: string[]
}

export interface TrackerReply {
  answers: AskAnswers
  text: string
  files: InboxFile[]
}

export interface QuestionsDeps {
  sessions: () => AskingSession[]
  /** Runs `call` on the tracker of the project's task (its feed's, BTN-66); `undefined` — that tracker is not connected. */
  tracker: <T>(project: string, task: string, call: (tracker: Tracker) => Promise<T>) => Promise<T> | undefined
  /** The language of the project's prompts, which a question in its tracker is posted in. */
  language: (project: string) => Language
  load: () => PostedQuestion[]
  save: (posted: PostedQuestion[]) => void
  answer: (project: string, task: string, sessionId: string, ask: string, reply: TrackerReply) => Promise<void>
  log: (line: string) => void
  now?: () => number
}

/** How long a question the session left is watched for the CLI's expiry: the transcript gets the call's result a moment later. */
const LEFT_WATCH_MS = 60_000
const RETRIED = new Set(['answer.busy', 'answer.machineOffline', 'chain.launching', 'chain.limitSpent', 'chain.notCurrent'])

const waitsOn = (session: AskingSession, question: PostedQuestion) =>
  session.task === question.task && session.sessionId === question.sessionId && session.ask?.id === question.ask

/**
 * What to do on a tick: post the new questions of current tasks, read the replies to the open ones, forget those the
 * session left. A question stays while its session waits on it, current or not, so a reply written meanwhile is read
 * once the chain takes the task again. `left` — the questions the session no longer waits on.
 */
export function questionPlan(
  sessions: AskingSession[],
  posted: PostedQuestion[],
): { post: AskingSession[]; read: PostedQuestion[]; keep: PostedQuestion[]; left: PostedQuestion[] } {
  const keep = posted.filter((each) => sessions.some((session) => waitsOn(session, each)))
  const left = posted.filter((each) => !keep.includes(each))
  const post = sessions.filter((session) => session.current && session.ask !== null && !keep.some((each) => each.task === session.task && each.ask === session.ask!.id))
  const read = keep.filter((each) => each.done !== true && sessions.some((session) => session.current && waitsOn(session, each)))
  return { post, read, keep, left }
}

/**
 * The reply that comments after the question make: the first one answers the question, the rest go along as text.
 * The intake's copies of GitHub comments are not the user's (BTN-262): an outsider must not answer a session.
 */
export function trackerReply(all: TrackerComment[], ask: Ask): Omit<TrackerReply, 'files'> | null {
  const comments = all.filter((comment) => !isCopy(comment.body))
  const bodies = comments.map((comment) => comment.body.trim()).filter((body) => body !== '')
  const answers = bodies.length === 0 ? null : trackerAnswers(bodies[0]!, ask)
  if (answers !== null) return { answers, text: bodies.slice(1).join('\n\n') }
  if (bodies.length === 0 && comments.every((comment) => comment.files.length === 0)) return null
  return { answers: {}, text: bodies.join('\n\n') }
}

/**
 * Puts the question with options (`Ask`) of a chain session to the user as a tracker comment with numbered options, and passes
 * the comments posted after it on to the session as its answer. A session that waits does not comment, so whatever
 * comes after the question is the user's.
 */
export class TrackerQuestions {
  private posted: PostedQuestion[]
  private running = false
  /**
   * The replies last read to each question, by its comment. A reply goes on only once a tick reads it as the one
   * before did: a tracker may write a message and its files apart (Huly does), and a read between them would lose the
   * files (BTN-1020).
   */
  private readonly seen = new Map<string, string>()
  /**
   * The questions the session left, by comment, since when: the CLI aborts an expired approval as it does one Remote
   * Control answered, and only the call's result in the transcript, which comes a moment later, tells them apart (EKR-140).
   */
  private readonly leaving = new Map<string, { question: PostedQuestion; since: number }>()

  constructor(private readonly deps: QuestionsDeps) {
    this.posted = deps.load()
  }

  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const sessions = this.deps.sessions()
      const plan = questionPlan(sessions, this.posted)
      if (plan.keep.length !== this.posted.length) this.store(plan.keep)
      for (const comment of this.seen.keys()) if (!plan.read.some((each) => each.comment === comment)) this.seen.delete(comment)
      await this.watchLeft(plan.left, sessions)
      for (const session of plan.post) await this.post(session)
      for (const question of plan.read) await this.read(question, sessions.find((session) => session.current && waitsOn(session, question))!)
    } finally {
      this.running = false
    }
  }

  private async watchLeft(left: PostedQuestion[], sessions: AskingSession[]): Promise<void> {
    const now = (this.deps.now ?? Date.now)()
    for (const question of left) this.leaving.set(question.comment, { question, since: now })
    for (const [comment, { question, since }] of this.leaving) {
      const session = sessions.find((each) => each.task === question.task && each.sessionId === question.sessionId)
      if (session?.expired?.includes(question.ask) === true) {
        this.leaving.delete(comment)
        await this.postExpired(session, question)
      } else if (session === undefined || now - since > LEFT_WATCH_MS) this.leaving.delete(comment)
    }
  }

  private async postExpired(session: AskingSession, question: PostedQuestion): Promise<void> {
    try {
      await this.deps.tracker(session.project, question.task, async (tracker) => tracker.comment?.(question.task, expiredComment(this.deps.language(session.project))))
      this.deps.log(`tracker: ${question.task}: the CLI stopped waiting on the question ${question.comment}; the tracker is told it expired`)
    } catch (error) {
      this.deps.log(`tracker: ${question.task}: the expiry of the question was not posted: ${englishOf(noticeOf(error))}`)
    }
  }

  private async post(session: AskingSession): Promise<void> {
    const ask = session.ask!
    try {
      // A journal only records the question: no reply is read from it, so it is done once posted.
      const posted = await this.deps.tracker(session.project, session.task, async (tracker) => {
        const journal = tracker.journal === true
        if (tracker.comment === undefined || (tracker.commentsAfter === undefined && !journal)) return null
        return { journal, comment: await tracker.comment(session.task, questionComment(ask, this.deps.language(session.project), journal)) }
      })
      if (posted == null) return
      const { comment, journal } = posted
      this.store([...this.posted, { task: session.task, sessionId: session.sessionId, ask: ask.id, comment, ...(journal ? { done: true } : {}) }])
      this.deps.log(`tracker: ${session.task}: the session's question is posted as the comment ${comment}`)
    } catch (error) {
      this.deps.log(`tracker: ${session.task}: the session's question was not posted: ${englishOf(noticeOf(error))}`)
    }
  }

  private async read(question: PostedQuestion, session: AskingSession): Promise<void> {
    let reply: TrackerReply | null
    try {
      reply =
        (await this.deps.tracker(session.project, question.task, async (tracker) => {
          const comments = (await tracker.commentsAfter?.(question.task, question.comment)) ?? []
          const read = trackerReply(comments, session.ask!)
          if (read === null) return null
          const shape = JSON.stringify(comments)
          if (this.seen.get(question.comment) !== shape) {
            this.seen.set(question.comment, shape)
            return null
          }
          return { ...read, files: await download(tracker, question.task, comments) }
        })) ?? null
    } catch (error) {
      this.deps.log(`tracker: ${question.task}: the replies to the question were not read: ${englishOf(noticeOf(error))}`)
      return
    }
    if (reply === null) return
    try {
      await this.deps.answer(session.project, question.task, question.sessionId, question.ask, reply)
    } catch (error) {
      const notice = noticeOf(error)
      this.deps.log(`tracker: ${question.task}: the reply from the tracker was not passed on: ${englishOf(notice)}`)
      if (RETRIED.has(notice.code)) return
    }
    this.store(this.posted.map((each) => (each === question ? { ...each, done: true } : each)))
  }

  private store(posted: PostedQuestion[]): void {
    this.posted = posted
    this.deps.save(posted)
  }
}

/** The files of the reply comments; one the tracker will not give stays a link in the text. */
async function download(tracker: Tracker, task: string, comments: TrackerComment[]): Promise<InboxFile[]> {
  const files: InboxFile[] = []
  for (const { name, file } of comments.flatMap((comment) => comment.files)) {
    try {
      const found = await tracker.file?.(task, file)
      if (found == null) continue
      const chunks: Uint8Array[] = []
      for await (const chunk of found.body) chunks.push(chunk)
      files.push({ name, data: Buffer.concat(chunks) })
    } catch {
      continue
    }
  }
  return files
}
