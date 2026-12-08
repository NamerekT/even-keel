import type { NOTIFY_NOTICES } from '../../../src/notice/en-notify.js'
import type { NoticeTexts } from '../../../src/notice/notice.js'

const day = (at: string) => at.slice(0, 10)

export const NOTIFY_NOTICES_RU = {
  'eventLog.chainEnded': () => 'у цепочки кончились задачи',
  'eventLog.signInEnds': (p) => `вход истекает ${day(p.at)}: войдите заново до этого`,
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
} satisfies { [K in keyof typeof NOTIFY_NOTICES]: NoticeTexts[K] }
