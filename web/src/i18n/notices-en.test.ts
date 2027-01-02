import { describe, expect, it } from 'vitest'
import { englishOf, notice, noticeParts, renderNotice, type Notice } from '../../../src/notice/notice.js'
import { noticesEn } from './notices-en.js'
import { noticesRu } from './notices-ru.js'
import { adviceRu } from './notices-advice-ru.js'
import { ADVICE } from '../../../src/notice/en-advice.js'

const page = (shown: Notice) => renderNotice(shown, noticesEn, ADVICE)
const russian = (shown: Notice) => renderNotice(shown, noticesRu, adviceRu)

describe('noticesEn', () => {
  it("drops the log's area prefix", () => {
    expect(page(notice('account.usedByApp', { app: 'VS Code' }))).toBe('VS Code uses this account; switch it to another one first')
    expect(page(notice('chain.noSession', { task: 'ABC-1' }))).toBe('no session of ABC-1 is known')
    expect(englishOf(notice('account.usedByApp', { app: 'VS Code' }))).toMatch(/^claude: /)
  })

  it('says in one short phrase why a launch choice starts nothing, with no list of models and no advice: the button is beside it (BTN-2113)', () => {
    const model = notice('chain.unknownModel', { task: 'ABC-1', model: 'Latest GPT Luna', agent: 'OpenCode', account: 'OpenCode Zen', known: ['opencode/big-pickle'] })
    expect(page(model)).toBe('ABC-1 waits: the account OpenCode Zen does not have the model “Latest GPT Luna”')
    expect(russian(model)).toBe('ABC-1 ждёт: у аккаунта OpenCode Zen нет модели «Latest GPT Luna»')
    const onlyAuto = notice('chain.unknownModel', { task: 'ABC-1', model: 'gpt-6-luna', agent: 'Copilot', account: 'Work', known: ['auto'] })
    expect(page(onlyAuto)).toBe('ABC-1 waits: the account Work does not have the model “gpt-6-luna”, only “auto”')
    expect(russian(onlyAuto)).toBe('ABC-1 ждёт: у аккаунта Work нет модели «gpt-6-luna», есть только «auto»')
    const agents = notice('chain.profileAgent', { task: 'ABC-1', agent: 'Codex', account: 'Work', accountAgent: 'Claude' })
    expect(page(agents)).toBe('ABC-1 waits: its profile is for Codex, and the account Work is of Claude')
    expect(russian(agents)).toBe('ABC-1 ждёт: профиль — для Codex, а аккаунт Work — Claude')
    const gone = notice('chain.noAccount', { task: 'ABC-1', agent: 'Codex', account: 'Work' })
    expect(page(gone)).toBe('ABC-1 waits: there is no Codex account Work')
    expect(russian(gone)).toBe('ABC-1 ждёт: аккаунта Codex Work нет')
    const none = notice('chain.noAccount', { task: 'ABC-1', agent: 'Codex', account: '' })
    expect(page(none)).toBe('ABC-1 waits: no Codex account is chosen')
    expect(russian(none)).toBe('ABC-1 ждёт: аккаунт Codex не выбран')
  })

  it("names Codex and keeps the prompt's area prefix", () => {
    expect(page(notice('account.codexHomeKept', {}))).toMatch(/^Codex's own account/)
    expect(page(notice('prompt.empty', { before: 'x', value: 'null' }))).toMatch(/^prompt: /)
  })

  it('shows the PR note refusal and recovery action in both languages, and reads old notices', () => {
    const refused = notice('review.noNote', { path: '.temp/pull.md', reason: 'tooLarge', limit: 65_536 })
    expect(page(refused)).toContain('65536 bytes')
    expect(russian(refused)).toContain('65536 байт')
    expect(page(notice('review.noNote', { path: 'old.md' }))).toBe('the session left no pull request description at old.md')
  })

  it('tells the user to have the session mark again from the chat, not to mark or press Resume: its new mark opens by itself (EKR-118)', () => {
    const refused = notice('review.noNote', { path: '.env.pr', reason: 'secret', limit: 65_536 })
    expect(page(refused)).toMatch(/; answer its session from the chat to write it under \.temp\/ and mark again: the chain goes on by itself$/)
    expect(page(refused)).not.toContain('Resume')
    expect(russian(refused)).toMatch(/; ответьте её сессии в чате, чтобы она записала его в \.temp\/ и пометила заново: цепочка пойдёт сама$/)
    expect(russian(refused)).not.toContain('Снять с паузы')
  })

  it('does not tell to fix access when the pause is on a refused PR note, in both languages (BTN-1148)', () => {
    const cause = notice('review.noNote', { path: '.env.local', reason: 'secret', limit: 65_536 })
    const paused = notice('review.notOpened', { task: 'ABC-1' }, { cause })
    expect(page(paused)).toMatch(/^the pull request of ABC-1 was not opened: PR description \.env\.local refused: /)
    expect(page(paused)).not.toContain('access')
    expect(russian(paused)).toMatch(/^pull request задачи ABC-1 не открыт: описание PR \.env\.local отклонено: /)
    expect(russian(paused)).not.toContain('доступ')
    expect(page(notice('review.notOpened', { task: 'ABC-1' }))).toContain('fix access')
  })

  it('gives a chain of causes one advice, the deepest notice’s, and the wrapper’s only above a cause without one (BTN-1149)', () => {
    const refused = notice('review.noNote', { path: '.temp/pull.md', reason: 'outside', limit: 65_536 })
    const paused = notice('review.notOpened', { task: 'ABC-1' }, { cause: refused })
    expect(page(paused)).toBe(
      'the pull request of ABC-1 was not opened: PR description .temp/pull.md refused: the file is outside the task folder; ' +
        'answer its session from the chat to write it under .temp/ and mark again: the chain goes on by itself',
    )
    expect(page(paused)).not.toContain('Resume')
    expect(russian(paused)).not.toContain('Снять с паузы')
    const denied = notice('review.notOpened', { task: 'ABC-1' }, { cause: notice('review.denied', { ci: 'GitHub', status: 403 }) })
    expect(page(denied)).toBe(
      'the pull request of ABC-1 was not opened (fix access and press Resume, answer its session from the chat, or skip the task): GitHub: the token was refused (HTTP 403); it needs to write pull requests of the repository',
    )
    expect(noticeParts(paused, noticesEn, ADVICE)).toEqual({
      head: 'the pull request of ABC-1 was not opened',
      reason: 'PR description .temp/pull.md refused: the file is outside the task folder',
      advice: 'answer its session from the chat to write it under .temp/ and mark again: the chain goes on by itself',
    })
    expect(noticeParts(notice('chain.noSession', { task: 'ABC-1' }), noticesEn, ADVICE)).toEqual({ head: 'no session of ABC-1 is known' })
  })

  it('sends a chat command a restart cut off to no task and no chain (BTN-2830)', () => {
    const chat = notice('machine.commandInterrupted', { command: 'chats.send' })
    expect(page(chat)).toBe('machine: the machine stopped in the middle of chats.send and does not run it again; try it again')
    expect(russian(chat)).not.toContain('цепочк')
    expect(page(notice('machine.commandInterrupted', { command: 'port.launch' }))).toContain('resume the chain')
  })

  it('has the advice of the same codes in both languages', () => {
    expect(Object.keys(adviceRu).sort()).toEqual(Object.keys(ADVICE).sort())
  })
})
