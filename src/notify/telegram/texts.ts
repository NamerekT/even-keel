import type { Language } from '../../language.js'

/** What the bot says in the chat, in the language of the settings (BTN-2034). */
const TEXTS = {
  en: {
    full: 'in full on the page',
    answerByText: 'Answer in text',
    openChat: 'Open the chat on the page',
    openPage: 'Open the page',
    promptTitle: (task: string) => `Answer for ${task}`,
    prompt: 'Write it in one message: it goes to the session as it is.',
    sent: (task: string) => `✓ Sent to ${task}.`,
    answered: (label: string) => `✓ Answered: ${label}`,
    answeredText: '✓ Answered in text',
    switched: (name: string) => `✓ Switched to ${name}`,
    answeredElsewhere: 'Answered on the page',
    closed: 'The question is already closed',
    stale: 'No longer current',
    unknown: 'This button is out of date: open the Even Keel page',
    failed: 'It did not go through: answer on the page',
    linked: 'Even Keel will send its notifications to this chat. Press the button to check that buttons work.',
    tryButton: 'Check the button',
    buttonsWork: '✓ Buttons work',
  },
  ru: {
    full: 'полностью — на странице',
    answerByText: 'Ответить текстом',
    openChat: 'Открыть чат на странице',
    openPage: 'Открыть на странице',
    promptTitle: (task: string) => `Ответ для ${task}`,
    prompt: 'Напиши его одним сообщением — уйдёт в сессию как есть.',
    sent: (task: string) => `✓ Отправлено в ${task}.`,
    answered: (label: string) => `✓ Ответ: ${label}`,
    answeredText: '✓ Ответ текстом отправлен',
    switched: (name: string) => `✓ Переключено на ${name}`,
    answeredElsewhere: 'Отвечено на странице',
    closed: 'Вопрос уже закрыт',
    stale: 'Уже не актуально',
    unknown: 'Кнопка устарела: открой страницу Even Keel',
    failed: 'Не дошло — ответь на странице',
    linked: 'Even Keel будет присылать уведомления в этот чат. Нажми кнопку — так проверим, что кнопки работают.',
    tryButton: 'Проверить кнопку',
    buttonsWork: '✓ Кнопки работают',
  },
} satisfies Record<Language, Record<string, unknown>>

export const telegramTexts = (language: Language) => TEXTS[language]
export type TelegramTexts = ReturnType<typeof telegramTexts>
