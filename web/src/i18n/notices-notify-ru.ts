import type { ResetKind } from '../../../src/limits/resets.js'
import type { NOTIFY_NOTICES } from '../../../src/notice/en-notify.js'
import type { NoticeTexts } from '../../../src/notice/notice.js'
import { reportLabel } from '../../../src/reports/label.js'

const day = (at: string) => at.slice(0, 10)
const RESET_KINDS: Record<ResetKind, string> = { full: 'полный', week: 'недельный', fable: 'Fable', fiveHour: 'пятичасовой', other: 'другой' }
const HOOK_NAMES: Record<string, string> = { ntfy: 'ntfy', discord: 'Discord', slack: 'Slack', webhook: 'Вебхук' }

export const NOTIFY_NOTICES_RU = {
  'eventLog.chainEnded': () => 'у цепочки кончились задачи',
  'eventLog.chainAtStop': () => 'цепочка дошла до стопа',
  'eventLog.signInEnds': (p) => `вход${p.machine === undefined ? '' : ` на «${p.machine}»`} истекает ${day(p.at)}: войдите заново до этого`,
  'eventLog.resetEnds': (p) =>
    `${p.accounts.length === 1 ? 'сброс лимита сгорает' : 'сбросы лимита сгорают'} ${day(p.at)}: ${p.accounts.map((each) => `${each.name} (${RESET_KINDS[each.kind]})`).join(', ')}`,
  'eventLog.resetUsed': (p) => `сброс лимита потрачен (${RESET_KINDS[p.kind] ?? p.kind})`,
  'eventLog.resetExpired': (p) => `сброс лимита сгорел неиспользованным (${RESET_KINDS[p.kind] ?? p.kind})`,
  'eventLog.report': (p) =>
    `${p.reports.length === 1 ? `готов отчёт за ${reportLabel(p, 'ru')}` : `готовы отчёты за ${reportLabel(p, 'ru')}, проектов: ${p.reports.length}`}: сделано ${p.done}${p.waits === null || p.waits === 0 ? '' : `, ждёт вас ${p.waits}`}`,
  'eventLog.update': (p) => `вышел Even Keel ${p.version}`,
  'eventLog.notifyAction': (p) =>
    p.what === 'answer'
      ? p.closed ? `ответ «${p.choice}» из ${p.via} пришёл, когда вопрос уже закрыт` : `ответ «${p.choice}» из ${p.via}`
      : p.closed ? `переключение на ${p.choice} из ${p.via} не сделано: на этот аккаунт сейчас не переключиться` : `переключено на ${p.choice} из ${p.via}`,
  'notify.unknownChannel': () => 'Такого канала уведомлений нет: обновите страницу',
  'notify.unknownKind': (p) => `Эта версия Even Keel не умеет слать в канал вида ${p.kind}: обновите Even Keel или уберите канал`,
  'notify.sendFailed': (p) => `Сообщение в ${p.channel} не доставлено`,
  'notify.actionUnknown': () => 'Действие этого уведомления уже не известно: откройте страницу Even Keel',
  'notify.actionClosed': () => 'Вопрос уже закрыт',
  'notify.zone': (p) => `Сервер не знает часовой пояс ${p.zone}`,
  'notify.pushNoDevices': () => 'Уведомления не получает ни один браузер: откройте страницу на устройстве и включите их там',
  'notify.pushFailed': (p) => `Сервис пушей не принял уведомление (${p.reason})`,
  'notify.telegramToken': () => 'Telegram не знает такого токена бота: скопируйте его у @BotFather ещё раз',
  'notify.telegramTaken': () => 'Канал Telegram с этим ботом уже есть',
  'notify.telegramNoChat': () => 'В боте ещё никто не нажал «Start»: откройте ссылку и нажмите',
  'notify.telegramNotLinked': () => 'У канала Telegram нет бота или чата: уберите его и подключите заново',
  'notify.telegramFailed': (p) => `Telegram не принял сообщение (${p.reason})`,
  'notify.ntfyServer': () => 'Сервер ntfy — адрес http:// или https://, например https://ntfy.sh',
  'notify.ntfyTopic': () => 'Тема — от 1 до 64 латинских букв, цифр, «-» или «_»',
  'notify.discordAddress': () => 'Это не адрес вебхука Discord: скопируйте его в настройках канала Discord → Интеграция → Вебхуки',
  'notify.slackAddress': () => 'Это не адрес входящего вебхука Slack: он начинается с https://hooks.slack.com/',
  'notify.hookAddress': () => 'Вебхуку нужен адрес http:// или https://',
  'notify.hookIsKind': (p) => `Это адрес ${p.kind}: добавьте его как канал ${p.kind}`,
  'notify.hookNotSet': () => 'У канала не сохранён адрес: уберите его и добавьте заново',
  'notify.hookFailed': (p) => `${HOOK_NAMES[p.kind] ?? p.kind} не принял сообщение (${p.reason})`,
  'config.reports': (p) => `В настройках отчётов неверно поле ${p.field}: исправьте его в настройках отчётов проекта или удалите ключ`,
  'reports.gone': () => 'Такого отчёта в этом проекте нет: откройте список его отчётов',
} satisfies { [K in keyof typeof NOTIFY_NOTICES]: NoticeTexts[K] }
