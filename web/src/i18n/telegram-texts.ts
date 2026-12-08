import { localized } from './index.js'

/** The Telegram channel (BTN-2034): its tile and the three steps of connecting a bot. */
export const telegramTexts = localized((language) =>
  language === 'ru'
    ? {
        title: 'Telegram',
        hint: 'Свой бот: ответ на вопрос сессии кнопкой или текстом прямо из чата.',
        tokenStep: 'Создай бота у @BotFather и вставь его токен.',
        token: 'Токен бота',
        noAddress: 'Хабу не нужен внешний адрес: Even Keel сам спрашивает Telegram о нажатиях.',
        next: 'Дальше',
        bot: (name: string) => `бот: @${name}`,
        other: 'Другой бот',
        startStep: 'Открой бота с телефона и нажми «Start» — так Even Keel узнает твой чат.',
        copyLink: 'Скопировать ссылку',
        open: 'Открыть в Telegram',
        waiting: 'ждём «Start»…',
        chat: (name: string) => `чат: ${name}`,
        tryStep: 'Пришлём пробное сообщение с кнопкой — нажми её, чтобы проверить кнопки.',
        pressed: 'кнопка работает',
        connect: 'Подключить',
      }
    : {
        title: 'Telegram',
        hint: 'Your own bot: answer a session’s question with a button or in words right from the chat.',
        tokenStep: 'Make a bot with @BotFather and paste its token.',
        token: 'Bot token',
        noAddress: 'The hub needs no outside address: Even Keel asks Telegram for the presses itself.',
        next: 'Next',
        bot: (name: string) => `bot: @${name}`,
        other: 'Another bot',
        startStep: 'Open the bot on your phone and press “Start” — that is how Even Keel learns your chat.',
        copyLink: 'Copy the link',
        open: 'Open in Telegram',
        waiting: 'waiting for “Start”…',
        chat: (name: string) => `chat: ${name}`,
        tryStep: 'We send a test message with a button — press it to check the buttons.',
        pressed: 'the button works',
        connect: 'Connect',
      },
)
