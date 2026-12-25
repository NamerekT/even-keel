import { describe, expect, it } from 'vitest'
import { answerComment, answersIn, chosenLabels, mapReplyFiles, otherAnswer, questionComment, questionsOf, refusedComment, replyParts, replyPrompt, toolAnswers, trackerAnswers, type Ask } from './ask.js'

const ASK: Ask = {
  id: 'toolu_1',
  questions: [
    {
      question: 'Which color?',
      header: 'Color',
      multiSelect: false,
      options: [
        { label: 'Red (Recommended)', description: 'Warm' },
        { label: 'Blue', description: '' },
      ],
    },
    { question: 'Which sizes?', header: 'Size', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'L', description: '' }] },
  ],
}
const ONE: Ask = { id: 'toolu_2', questions: [ASK.questions[0]!] }

describe('questionsOf', () => {
  it('reads nothing from a malformed input', () => {
    expect(questionsOf(undefined)).toEqual([])
    expect(questionsOf({ questions: 'no' })).toEqual([])
  })
})

describe('toolAnswers', () => {
  it('reads the string answers of a tool result', () => {
    expect(toolAnswers({ answers: { 'Which color?': 'Blue', bad: 1 } })).toEqual({ 'Which color?': 'Blue' })
    expect(toolAnswers({ answers: {} })).toBeNull()
    expect(toolAnswers('User has answered')).toBeNull()
  })
})

describe('chosenLabels', () => {
  it('splits the CLI answer into the labels it names', () => {
    expect(chosenLabels(ASK.questions[1]!, 'S, L')).toEqual(['S', 'L'])
    expect(chosenLabels(ASK.questions[0]!, 'Red (Recommended)')).toEqual(['Red (Recommended)'])
    expect(chosenLabels(ASK.questions[0]!, 'something else')).toEqual([])
    expect(chosenLabels(ASK.questions[0]!, undefined)).toEqual([])
  })
})

describe('otherAnswer', () => {
  it('is the part of the answer that names no option', () => {
    expect(otherAnswer(ASK.questions[0]!, 'something else')).toBe('something else')
    expect(otherAnswer(ASK.questions[0]!, 'Blue')).toBe('')
    expect(otherAnswer(ASK.questions[1]!, 'S, my own, L')).toBe('my own')
    expect(otherAnswer(ASK.questions[1]!, undefined)).toBe('')
  })
})

describe('replyPrompt', () => {
  it('gives only the answer lines, the comment and the files for a question in the transcript', () => {
    const prompt = replyPrompt(
      { from: 'page', answers: { 'Which color?': 'Blue', 'Which sizes?': 'S, L' }, text: 'Also tidy up', files: ['C:/w/.temp/inbox/a.png'] },
      ASK,
      'en',
    )
    expect(prompt).toBe('- "Which color?" → Blue\n- "Which sizes?" → S, L\n\nAlso tidy up\n\nFiles from the user:\n- C:/w/.temp/inbox/a.png\n')
  })

  it('gives a plain reply as the user wrote it', () => {
    expect(replyPrompt({ from: 'tracker', answers: {}, text: 'Go with B', files: [] }, null, 'ru')).toBe('Go with B\n')
  })

  it('keeps an answer on one line', () => {
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'my\nown' }, text: '', files: [] }, ONE, 'en')
    expect(answersIn(prompt, ONE)).toEqual({ 'Which color?': 'my own' })
  })

  it('names a question left without an answer, so the session sees it was not answered (BTN-1778)', () => {
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': ' ', 'Which sizes?': 'S' }, text: '', files: [] }, ASK, 'en')

    expect(prompt).toBe('- "Which color?"\n- "Which sizes?" → S\n')
    expect(replyParts(prompt, ASK)).toEqual({ answers: { 'Which sizes?': 'S' }, text: '', files: [] })
  })

  it('names no question for a reply in words alone', () => {
    expect(replyPrompt({ from: 'page', answers: {}, text: 'Go', files: [] }, ASK, 'en')).toBe('Go\n')
  })

  it('refuses an empty reply', () => {
    expect(() => replyPrompt({ from: 'page', answers: { 'Which color?': ' ' }, text: ' ', files: [] }, ONE, 'en')).toThrow()
  })

  it('repeats a question the stop lost in one line, with the description of the chosen option', () => {
    const lost: Ask = { ...ASK, unsaved: true }
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'Red (Recommended)', 'Which sizes?': 'S, L' }, text: '', files: [] }, lost, 'en')

    expect(prompt).toBe(
      'The question you asked through AskUserQuestion was lost when the session restarted:\n- "Which color?" → Red (Recommended)\n  Red (Recommended) — Warm\n- "Which sizes?" → S, L\n',
    )
    expect(answersIn(prompt, lost)).toEqual({ 'Which color?': 'Red (Recommended)', 'Which sizes?': 'S, L' })
  })

  it('repeats a lost question for a reply that answers it in its own words', () => {
    const prompt = replyPrompt({ from: 'tracker', answers: {}, text: 'Neither, go green', files: [] }, { ...ONE, unsaved: true }, 'en')

    expect(prompt).toBe('The question you asked through AskUserQuestion was lost when the session restarted:\n- "Which color?"\n\nNeither, go green\n')
  })
})

describe('answersIn', () => {
  it('reads back the answers of a reply prompt', () => {
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'Blue' }, text: '', files: [] }, ASK, 'ru')
    expect(answersIn(prompt, ASK)).toEqual({ 'Which color?': 'Blue' })
  })
})

describe('replyParts', () => {
  const FILES = ['C:/w/.temp/inbox/a.png']

  it('takes the answers, the own words and the files out of a reply prompt', () => {
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'Blue' }, text: 'Also\n\ntidy up', files: FILES }, ASK, 'en')
    expect(replyParts(prompt, ASK)).toEqual({ answers: { 'Which color?': 'Blue' }, text: 'Also\n\ntidy up', files: FILES })
  })

  it('reads a reply the CLI got with a line break first, so it did not start with a dash', () => {
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'Blue' }, text: 'Go', files: [] }, ASK, 'en')
    expect(replyParts(`\n${prompt}`, ASK)).toEqual({ answers: { 'Which color?': 'Blue' }, text: 'Go', files: [] })
  })

  it('reads the answers of a lost question without the call', () => {
    const lost: Ask = { ...ASK, unsaved: true }
    const prompt = replyPrompt({ from: 'page', answers: { 'Which color?': 'Red (Recommended)' }, text: 'Go', files: [] }, lost, 'ru')
    expect(replyParts(prompt, null)).toEqual({ answers: { 'Which color?': 'Red (Recommended)' }, text: 'Go', files: [] })
  })

  // BTN-2102: a Claude session gets a picture as `@"path"`, which the CLI attaches; the feed shows the file.
  it('reads a file named by @ back as its path', () => {
    const prompt = replyPrompt({ from: 'page', answers: {}, text: 'Look', files: ['C:/w/.temp/inbox/my shot.png', 'C:/w/.temp/inbox/log.txt'] }, null, 'en')
    const mentioned = mapReplyFiles(prompt, (file) => (file.endsWith('.png') ? `@"${file}"` : file))
    expect(mentioned).toContain('- @"C:/w/.temp/inbox/my shot.png"\n- C:/w/.temp/inbox/log.txt')
    expect(replyParts(mentioned, null)).toEqual({ answers: {}, text: 'Look', files: ['C:/w/.temp/inbox/my shot.png', 'C:/w/.temp/inbox/log.txt'] })
  })

  it('maps only the lines of the files block', () => {
    const prompt = '- a.png\n\nFiles from the user:\n- b.png\n\n- c.png\n'
    expect(mapReplyFiles(prompt, (file) => `@"${file}"`)).toBe('- a.png\n\nFiles from the user:\n- @"b.png"\n\n- c.png\n')
  })

  it('leaves answer-like lines of a plain prompt in its text', () => {
    expect(replyParts('- "Which color?" → Blue', null)).toEqual({ answers: {}, text: '- "Which color?" → Blue', files: [] })
  })

  // BTN-2384: a pasted answer is the person's text, not an answer they gave.
  it.each([
    ['an answered one', { 'Which color?': 'Blue' }],
    ['no answered one', {}],
  ])('keeps pasted answer lines in the words beside %s', (_name, answers) => {
    const text = '- "Which color?" → Red\n- "Which sizes?" → S'
    for (const [ask, known] of [[ASK, ASK], [{ ...ASK, unsaved: true as const }, null]]) {
      const prompt = replyPrompt({ from: 'page', answers, text, files: [] }, ask, 'en')
      expect(replyParts(prompt, known)).toEqual({ answers, text, files: [] })
    }
  })

  it('reads a reply prompt of the old shape, with the source and the explanations', () => {
    const page = [
      "The user's reply from the Even Keel page.",
      'Your AskUserQuestion call above got no answer in the tool itself: the session was stopped and resumed to pass the answer on. If the call ended in an error or an interruption, that is the stop; the answer is below.',
      '',
      '- "Which color?" → Blue',
      '',
      "The user's comment:",
      'Also tidy up',
      '',
      'Files from the user:',
      '- C:/w/.temp/inbox/a.png',
      '',
    ].join('\n')
    expect(replyParts(page, ONE)).toEqual({ answers: { 'Which color?': 'Blue' }, text: 'Also tidy up', files: FILES })

    const lost = [
      'Ответ пользователя комментарием в трекере.',
      'Ты задал пользователю вопрос через AskUserQuestion. Чтобы передать ответ, сессию остановили и продолжили, а сообщение с вызовом CLI записать не успел: выше нет ни вызова, ни текста, который ты написал перед ним. Вот что ты спросил, ответ ниже.',
      '',
      'Which color?',
      '1. Red (Recommended) — Warm',
      '2. Blue',
      '',
      'Neither, go green',
      '',
    ].join('\n')
    expect(replyParts(lost, null)).toEqual({ answers: {}, text: 'Neither, go green', files: [] })
  })
})

describe('questionComment', () => {
  it('numbers the options of each question', () => {
    const comment = questionComment(ASK, 'en')
    expect(comment).toContain('1. Which color? _(Color)_')
    expect(comment).toContain('1. Red (Recommended) — Warm\n2. Blue')
    expect(comment).toContain('a line per question')
    expect(questionComment(ONE, 'en')).toContain('`1, 3`')
  })

  it('shows an option’s preview after the options in a fence longer than any it holds', () => {
    const previewed: Ask = {
      id: 'toolu_3',
      questions: [{ question: 'Allow?', header: '', multiSelect: false, options: [{ label: 'Allow', description: '', preview: 'echo ```\nls' }, { label: 'Deny', description: '' }] }],
    }
    expect(questionComment(previewed, 'en')).toContain('1. Allow\n2. Deny\n\n**Allow**\n\n````\necho ```\nls\n````')
  })

  it('in a journal only records the question and points to the chat', () => {
    const comment = questionComment(ONE, 'en', true)
    expect(comment).toContain('1. Red')
    expect(comment).not.toContain('Reply with a comment')
    expect(comment).toContain('chat on the page')
  })
})

describe('refusedComment (BTN-2408)', () => {
  it('records the question with its numbered options and says where an answer is read, not that the session waits', () => {
    const comment = refusedComment(ONE.questions, 'en')
    expect(comment).toContain('1. Red')
    expect(comment).toMatch(/unattended mode/i)
    expect(comment).toMatch(/session’s chat/)
    expect(comment).not.toMatch(/waits for an answer|Reply with a comment/)
    expect(refusedComment(ONE.questions, 'ru')).toMatch(/без присмотра/)
  })
})

describe('answerComment', () => {
  it('lists each question with its answer, then the text; nothing to record gives none', () => {
    expect(answerComment({ 'Which color?': 'Blue' }, ' and quickly ', 'en')).toBe('**Answer to the session**\n\n- Which color? — **Blue**\n\nand quickly')
    expect(answerComment({}, 'Plain text.', 'ru')).toBe('**Ответ сессии**\n\nPlain text.')
    expect(answerComment({}, '  ', 'en')).toBeNull()
  })
})

describe('trackerAnswers', () => {
  it('reads an option number, several numbers and plain text for one question', () => {
    expect(trackerAnswers('2', ONE)).toEqual({ 'Which color?': 'Blue' })
    expect(trackerAnswers(' 1 ', ONE)).toEqual({ 'Which color?': 'Red (Recommended)' })
    expect(trackerAnswers('Green, please', ONE)).toEqual({ 'Which color?': 'Green, please' })
  })

  it('keeps numbers as text when they do not fit the question', () => {
    expect(trackerAnswers('1, 2', ONE)).toEqual({ 'Which color?': '1, 2' })
    expect(trackerAnswers('3', ONE)).toEqual({ 'Which color?': '3' })
  })

  it('reads a line per question for several', () => {
    expect(trackerAnswers('2\n1, 2', ASK)).toEqual({ 'Which color?': 'Blue', 'Which sizes?': 'S, L' })
    expect(trackerAnswers('1 2', { ...ASK, questions: [ASK.questions[1]!] })).toEqual({ 'Which sizes?': 'S, L' })
  })

  it('reads numbers apart only with a separator between them', () => {
    const sizes: Ask = { ...ASK, questions: [ASK.questions[1]!] }
    for (const comment of ['1,2', '1, 2', '1 2', '1;2', '1 ; 2']) expect(trackerAnswers(comment, sizes)).toEqual({ 'Which sizes?': 'S, L' })
    for (const comment of ['12', '1,,2', '1,2x', 'a']) expect(trackerAnswers(comment, sizes)).toEqual({ 'Which sizes?': comment })
  })

  it('reads a long run of digits in linear time', () => {
    const comment = `${'1'.repeat(100_000)}x`
    const start = performance.now()
    expect(trackerAnswers(comment, ONE)).toEqual({ 'Which color?': comment })
    expect(performance.now() - start).toBeLessThan(100)
  })

  it('gives up on a comment that does not match the questions', () => {
    expect(trackerAnswers('just do it', ASK)).toBeNull()
    expect(trackerAnswers('   ', ONE)).toBeNull()
  })
})
