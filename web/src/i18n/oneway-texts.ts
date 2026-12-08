import { localized } from './index.js'

/** The one-way channels (BTN-2035): ntfy, Discord, Slack and a webhook — their tiles and forms. */
export const onewayTexts = localized((language) =>
  language === 'ru'
    ? {
        ntfy: {
          title: 'ntfy',
          hint: 'Приложение ntfy на телефоне: ntfy.sh или свой сервер.',
          lead: 'Подпишись на тему в приложении ntfy. Нажатие на уведомление откроет нужное место страницы.',
        },
        discord: {
          title: 'Discord',
          hint: 'Сообщение в канал сервера Discord через его вебхук.',
          lead: 'Настройки канала Discord → Интеграция → Вебхуки → «Новый вебхук» → «Копировать URL вебхука».',
        },
        slack: {
          title: 'Slack',
          hint: 'Сообщение в канал Slack через входящий вебхук.',
          lead: 'Добавь в Slack приложение Incoming WebHooks, выбери канал и скопируй адрес вебхука. Работает и на бесплатном плане.',
        },
        webhook: {
          title: 'Вебхук',
          hint: 'Home Assistant, лампа на столе: JSON события на свой адрес.',
          lead: 'Even Keel пришлёт POST с JSON события: вид, группа, проект, задача, текст и ссылка на страницу.',
        },
        server: 'Сервер',
        topic: 'Тема',
        topicHint: 'Кто знает тему на ntfy.sh, тот читает её уведомления: возьми длинную, которую не угадать.',
        token: 'Токен доступа (необязательно)',
        tokenHint: 'Нужен, если тема на твоём сервере закрыта: токен вида tk_… из ntfy.',
        url: 'Адрес вебхука',
        urlHint: 'Адрес — сам по себе ключ: Even Keel хранит его как прочие ключи и не показывает на карточке.',
        oneWay: 'Кнопок в сообщении нет: ответить на вопрос можно по ссылке на странице.',
        add: 'Добавить',
        adding: 'Шлём пробное сообщение…',
      }
    : {
        ntfy: {
          title: 'ntfy',
          hint: 'The ntfy app on your phone: ntfy.sh or your own server.',
          lead: 'Subscribe to the topic in the ntfy app. A tap on a notification opens the right place of the page.',
        },
        discord: {
          title: 'Discord',
          hint: 'A message to a Discord server’s channel through its webhook.',
          lead: 'The Discord channel’s settings → Integrations → Webhooks → “New Webhook” → “Copy Webhook URL”.',
        },
        slack: {
          title: 'Slack',
          hint: 'A message to a Slack channel through an Incoming Webhook.',
          lead: 'Add the Incoming WebHooks app to Slack, pick the channel and copy the webhook’s address. The free plan has it too.',
        },
        webhook: {
          title: 'Webhook',
          hint: 'Home Assistant, a desk lamp: the event’s JSON to an address of your own.',
          lead: 'Even Keel sends a POST with the event’s JSON: its kind, group, project, task, text and a link to the page.',
        },
        server: 'Server',
        topic: 'Topic',
        topicHint: 'Anyone who knows a topic on ntfy.sh reads its notifications: take a long one nobody guesses.',
        token: 'Access token (optional)',
        tokenHint: 'Needed when the topic on your server is closed: a tk_… token from ntfy.',
        url: 'Webhook address',
        urlHint: 'The address is a key in itself: Even Keel keeps it as the other keys and never shows it on the card.',
        oneWay: 'The message has no buttons: a question is answered through its link to the page.',
        add: 'Add',
        adding: 'Sending a test message…',
      },
)
