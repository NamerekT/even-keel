import { plural } from './plural.js'

/** The list of projects at the left of every page (BTN-2528). */
export const railRu = {
  label: 'Проекты',
  question: 'Вопрос',
  paused: 'Пауза',
  error: 'Ошибка',
  starting: 'Запускается…',
  queued: (place: number) => `В очереди: ${place}-й`,
  ready: (count: number) => `${count} ${plural('ru', count, { one: 'задача готова', few: 'задачи готовы', many: 'задач готово', other: 'задачи готовы' })}`,
  lastChat: (ago: string) => `Последний чат ${ago}`,
  reading: 'Читаю задачи…',
  none: 'Нет задач',
  moreLanes: 'Ещё в работе',
  openQuestion: 'Открыть вопрос',
  chatsWaiting: (count: number) => `${count} ${plural('ru', count, { one: 'чат ждёт', few: 'чата ждут', many: 'чатов ждут', other: 'чата ждут' })} вас`,
  chatsUnread: (count: number) => `Непрочитанных чатов: ${count}`,
  quiet: 'Тихие',
  quietTip: 'Проекты, где две недели не было ни чатов, ни запусков',
  tests: 'Тестовые',
  waits: (count: number) => `${count} ${plural('ru', count, { one: 'ждёт', other: 'ждут' })} вас`,
  add: 'Добавить проект',
  fold: 'Свернуть список',
  unfold: 'Развернуть список',
  lamp: { ready: 'готов к запуску', none: 'не запущен', queued: 'в очереди' },
}
