import type { Language } from '../language.js'

/** The lines a reply prompt puts around the person's words (`ask.ts`), and what they are known by when read back. */

export const LOST_LINE: Record<Language, string> = {
  en: 'The question you asked through AskUserQuestion was lost when the session restarted:',
  ru: 'Вопрос, который ты задал через AskUserQuestion, потерялся при перезапуске сессии:',
}

export const FILES_HEAD: Record<Language, string> = {
  en: 'Files from the user:',
  ru: 'Файлы от пользователя:',
}

/** The lines reply prompts carried before they were cut down to the answers (BTN-182): read back from old transcripts. */
const LEGACY = {
  intros: [
    'Ответ пользователя со страницы Even Keel.',
    'Ответ пользователя комментарием в трекере.',
    "The user's reply from the Even Keel page.",
    "The user's reply as a comment in the tracker.",
  ],
  asked: [
    'Твой вызов AskUserQuestion выше остался без ответа в самом инструменте: сессию остановили и продолжили, чтобы передать ответ. Если вызов завершился ошибкой или прерыванием — это из-за остановки, ответ ниже.',
    'Your AskUserQuestion call above got no answer in the tool itself: the session was stopped and resumed to pass the answer on. If the call ended in an error or an interruption, that is the stop; the answer is below.',
  ],
  /** Followed by the questions with numbered options, up to a blank line. */
  lost: [
    'Ты задал пользователю вопрос через AskUserQuestion. Чтобы передать ответ, сессию остановили и продолжили, а сообщение с вызовом CLI записать не успел: выше нет ни вызова, ни текста, который ты написал перед ним. Вот что ты спросил, ответ ниже.',
    'You asked the user a question through AskUserQuestion. To pass the answer on, the session was stopped and resumed, and the CLI had not saved the message with the call: neither the call nor the text you wrote before it is in the conversation. Here is what you asked, the answer is below.',
  ],
  comments: ['Комментарий пользователя:', "The user's comment:"],
}

export const SERVICE_LINES = new Set([...LEGACY.intros, ...LEGACY.asked, ...LEGACY.comments, ...Object.values(LOST_LINE)])
export const LEGACY_LOST = new Set(LEGACY.lost)
export const FILES_HEADS = new Set(Object.values(FILES_HEAD))
