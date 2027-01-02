import { wizardRU, projectRU, settingsRU, setupRU } from './project-forms-ru.js'
import { statsRU } from './stats-ru.js'
import { toolsRU, packagesRU, chainRU, cardRU } from './workspace-ru.js'
import { accountRu } from './account-ru.js'
import { addAccount } from './add-account-ru.js'
import { sharedRu } from './shared-ru.js'
import { signInRu } from './sign-in-ru.js'
import { helpRu } from './help-ru.js'
import { sessionRu } from './session-ru.js'
import { ciRu, ciKindsRu } from './ci-ru.js'
import { chatsRu } from './chats-ru.js'
import { badgeRu } from './badge-ru.js'
import { stateDbRu } from './state-db-ru.js'
import { dictationRu } from './dictation-ru.js'
import { leaksRu } from './leaks-ru.js'
import { profilesRu } from './profiles-ru.js'
import { demoRu } from './demo-ru.js'
import { creationRu } from './creation-ru.js'
import { transferRu } from './transfer-ru.js'
import { componentsRu } from './components-ru.js'
import { labelsRu } from './labels-ru.js'
import { milestonesRu } from './milestones-ru.js'
import { launchRu } from './launch-ru.js'
import { machinesRu } from './machines-ru.js'
import { poolRu } from './pool-ru.js'
import { machinePageRu } from './machine-page-ru.js'
import { machinePanelRu } from './machine-panel-ru.js'
import type { UpdateBlock, UpdateStep } from '../../../src/updates/model.js'
import type { ContextResets } from '../state.js'
import { noticesRu } from './notices-ru.js'
import { adviceRu } from './notices-advice-ru.js'
import type { NoticeAdvice } from '../../../src/notice/notice.js'
import { eventsRu } from './events-ru.js'
import { hotkeysRu } from './hotkeys-ru.js'
import { railRu } from './rail-ru.js'
import { searchRu } from './search-ru.js'
import { plural } from './plural.js'
import { keysRu } from './keys.js'

const forms = (one: string, few: string, many: string) => (count: number) => plural('ru', count, { one, few, many, other: few })
const counted = (one: string, few: string, many: string) => (count: number) => `${count} ${forms(one, few, many)(count)}`
/** The calls of a group in the chat by kind: files for edits and reads, steps for the browser, calls for the rest. */
export type ToolCounts = Record<'edit' | 'read' | 'search' | 'run' | 'page' | 'other', number>
/** What a profile's token is used for, a line of rights each in its dialog (EKR-9). */
export type RightsUse = 'tracker' | 'ci' | 'pullRequests'

const launches = counted('запуск', 'запуска', 'запусков')
const launchesGenitive = counted('запуска', 'запусков', 'запусков')
const tasks = counted('задача', 'задачи', 'задач')
const fixes = counted('починка', 'починки', 'починок')
const fixOf = (red: string | null) => (red === null ? 'Починка main' : `Починка main: ${red}`)
const PLACE_LABELS: Record<string, string> = { github: 'Репозиторий на GitHub', gitlab: 'Проект на GitLab', forgejo: 'Репозиторий на Forgejo' }

export const ru = {
  notice: noticesRu,
  advice: adviceRu as NoticeAdvice,
  common: {
    /** Task keys for a tip: the first 20, then "и ещё N". */
    taskKeys: keysRu,
    close: 'Закрыть',
    retry: 'Повторить',
    cancel: 'Отмена',
    hide: 'Скрыть',
    apply: 'Применить',
    open: 'Открыть',
    remove: 'Удалить',
    restore: 'Вернуть',
    total: 'Всего',
    max: 'Макс.',
    noData: 'нет данных',
    reading: 'Читаю транскрипт…',
    readingOptions: 'Читаю значения…',
    opening: 'Открываю…',
    copyCommand: 'Скопировать команду',
    copyPath: 'Скопировать путь',
    copyCode: 'Скопировать',
    commandCopied: 'Скопировано',
  },
  units: {
    day: 'д',
    days: 'дн',
    hour: 'ч',
    minute: 'мин',
    minuteShort: 'м',
    second: 'с',
    percent: (value: string) => `${value} %`,
  },
  time: {
    justNow: 'только что',
    ago: (span: string) => `${span} назад`,
    agoShort: (count: number, unit: 'minute' | 'hour') => `${count} ${unit === 'minute' ? 'мин' : 'ч'} назад`,
    since: 'с',
  },
  app: {
    connecting: 'Подключение…',
    noServer: 'Нет связи с сервером Even Keel.',
    blocked: (reason: string) => `Even Keel ничего не запустил и ничего не записал. ${reason}`,
  },
  header: {
    nav: 'Навигация',
    stats: 'Статистика',
    tools: 'Инструменты',
    settings: 'Настройки',
    menu: 'Меню',
    hotkeys: 'Горячие клавиши',
    documentation: 'Документация',
    documentationTitle: 'Откроется сайт документации в новой вкладке',
    gear: (level: string) => `Настройки и состояние: ${level}`,
  },
  report: {
    row: 'Сообщить о проблеме',
    bug: 'Ошибка',
    cliUpdate: 'Сломалось после обновления CLI',
    setup: 'Не получается установить',
    question: 'Вопрос или идея',
    vulnerability: 'Уязвимость —',
    privately: 'только приватно',
    external: 'Откроется GitHub в новой вкладке',
  },
  hotkeys: hotkeysRu,
  rail: railRu,
  search: searchRu,
  updates: {
    version: (version: string) => `Even Keel ${version}`,
    available: (version: string) => `доступна ${version}`,
    availableTitle: 'Открыть релиз на GitHub',
    toastTitle: (version: string) => `Доступна версия ${version}`,
    toastBody: (current: string) => `Установлена ${current}. Открыть описание релиза на GitHub.`,
    mute: 'Больше не показывать',
    close: 'Закрыть',
    open: 'Обновить…',
    openTitle: 'Список изменений и кнопка обновления',
    back: (version: string) => `вернуть ${version}`,
    windowTitle: 'Обновление Even Keel',
    installed: 'Установлена',
    latest: 'Последний релиз',
    upToDate: 'Установлен последний релиз.',
    checkOff: 'Even Keel не ищет новые версии: «Проверять новые версии» выключено в Настройках → Интерфейс.',
    byHand: 'Релиз-кандидат или другую версию окно не предлагает, их ставят вручную.',
    howByHand: 'Как обновить вручную',
    allReleases: 'Все релизы',
    changes: 'Что изменится',
    noNotes: 'У релиза нет описания.',
    onGithub: 'На GitHub',
    reverted: 'Релиз-откат',
    revertedBody: 'Он возвращает то, что изменил один из прежних релизов:',
    update: (version: string) => `Обновить до ${version}`,
    updateHint: (source: 'git' | 'npm') =>
      `Служба дождётся, пока цепочки не будут в запуске, передаче или закрытии задачи, остановится, ${source === 'npm' ? 'поставит релиз через npm' : 'перейдёт на тег релиза, поставит зависимости, соберётся'} и запустится снова, а страница перезагрузится сама. Если новая версия не поднимется, вернётся та, что работает сейчас.`,
    blocked: {
      container: 'Кнопки нет: контейнер обновляет Docker. Выполните одну из команд на хосте, в папке с compose.yaml.',
      global: 'Кнопки нет: пакет npm поставлен не глобально, и его папка может пропасть. Поставьте его через npm install --global even-keel.',
      service: 'Кнопки нет: Even Keel запущен не службой (npm start), и перезапустить его некому. Обновляйтесь вручную, как в README.',
      git: 'Кнопки нет: папка Even Keel — не git-чекаут. Обновляйтесь вручную, как в README.',
      dirty: 'Кнопки нет: в чекауте есть незакоммиченные изменения. Закоммитьте или уберите их — или обновляйтесь вручную.',
      tag: 'Кнопки нет: чекаут не на релизном теге установленной версии — это рабочая копия разработчика или установка, которую собирает CI. Она обновляется так, как настроена.',
      checking: 'Чекаут ещё читается…',
    } as Record<UpdateBlock, string>,
    container: { pull: 'Наш образ', build: 'Свой Dockerfile поверх нашего' },
    previous: 'Прежняя версия',
    revert: (version: string) => `Вернуть ${version}`,
    revertHint: (version: string) => `Возвращает ${version} — версию, с которой обновились, — тем же способом, что и обновление.`,
    revertStorage: (version: string) =>
      `Кнопки нет: эта версия перевела хранилище на новый формат, и ${version} его не прочитает. Вернуться можно только из копий .bak, и всё записанное после обновления пропадёт — порядок в docs/guide/updating.md, раздел «Going back». Лучше дождаться релиза-отката.`,
    progressSettling: (mode: 'update' | 'revert' | 'restart', version: string, projects: string[]) =>
      `${mode === 'restart' ? 'Перезапуск' : `${mode === 'update' ? 'Обновление до' : 'Возврат на'} ${version}`}: ждём ${projects.join(', ')}`,
    progressRunning: (mode: 'update' | 'revert' | 'restart', version: string) =>
      mode === 'restart' ? 'Перезапуск…' : `${mode === 'update' ? 'Обновление до' : 'Возврат на'} ${version}…`,
    progressBody: 'Служба перезапускается, страница перезагрузится сама.',
    resultDone: (mode: 'update' | 'revert', version: string) => `${mode === 'update' ? 'Обновлено до' : 'Возвращена'} ${version}`,
    resultFailed: (mode: 'update' | 'revert', version: string) => `${mode === 'update' ? 'Обновление до' : 'Возврат на'} ${version} не удался`,
    resultBody: (step: string, rollback: 'none' | 'done' | 'failed' | 'moved', from: string, rollbackStep: string) =>
      rollback === 'done'
        ? `Шаг «${step}». Вернулась ${from}.`
        : rollback === 'failed'
          ? `Шаг «${step}». Вернуть ${from} тоже не удалось, шаг «${rollbackStep}»: смотрите logs/update.log.`
          : rollback === 'moved'
            ? `Шаг «${step}». Чекаут тем временем сдвинулся, откат не делался: смотрите logs/update.log.`
            : `Шаг «${step}».`,
    resultDoneBody: (from: string) => `Прежняя версия — ${from}.`,
    rebuildFailed: (commit: string) => `Пересборка на ${commit} не поднялась`,
    rebuildRestored: (commit: string) => `Хаб вернулся на ${commit}.`,
    rebuildOnward: (commit: string) => `Тем временем в чекаут влили новый коммит: хаб собран и запущен на ${commit}.`,
    rebuildMoved: (commit: string) =>
      `Чекаут сдвинулся во время пересборки — откат не делался: ${commit} не возвращён, чекаут оставлен как есть. Следующий зелёный пуш соберёт заново.`,
    steps: {
      settle: 'ожидание цепочек',
      stop: 'остановка службы',
      fetch: 'получение тегов',
      checkout: 'переход на тег релиза',
      restore: 'возврат прежнего коммита',
      install: 'установка зависимостей',
      build: 'сборка',
      start: 'запуск службы',
      answer: 'ответ службы',
      launch: 'запуск процесса обновления',
    } as Record<UpdateStep, string>,
    details: 'Подробнее',
    output: 'Вывод',
    log: 'Весь журнал — logs/update.log в папке Even Keel.',
  },
  toast: {
    region: 'Уведомления',
  },
  events: eventsRu,
  slotWait: {
    dirty: (slot: string, count: number, shown: string[], more: number): string =>
      count === 0
        ? `В слоте ${slot} есть незакоммиченные изменения.`
        : `В слоте ${slot} ${count} ${forms('незакоммиченный файл', 'незакоммиченных файла', 'незакоммиченных файлов')(count)}: ${shown.join(', ')}${more > 0 ? ` и ещё ${more}` : ''}`,
    busy: (slot: string, tasks: string[]): string => `Слот ${slot} занят: ${tasks.join(', ')} ещё посреди хода.`,
    copyPath: 'Скопировать путь папки',
    copied: 'Скопировано',
    open: (task: string): string => `Открыть ${task}`,
  },
  fix: {
    launch: 'Выбрать запуск',
    project: 'Открыть настройки проекта',
    shared: 'Открыть настройку',
    trackers: 'Открыть Настройки → Трекеры и CI',
    page: 'Открыть Настройки → Интерфейс',
    signIn: 'Открыть Настройки → Вход и устройства',
    machines: 'Открыть Настройки → Машины',
    accounts: 'Открыть Аккаунты',
    addOn: 'Добавить аккаунт',
    signInAccount: 'Войти',
    moves: 'Открыть статусы при действиях',
    milestoneOrder: 'Открыть порядок вех',
    guide: 'Как исправить',
    resume: 'Проверить и продолжить',
    packages: 'Открыть пакеты проекта',
    machine: 'Открыть страницу машины',
    identity: 'Указать',
    enableProfile: 'Включить',
    stopChains: (count: number): string => (count > 1 ? 'Остановить цепочки' : 'Остановить цепочку'),
    takeOver: 'Перехватить папку',
    takeOverTitle: 'Перехватить папку?',
    takeOverQuestion: (project: string, machine: string): string =>
      `Папка проекта ${project} забирается у машины ${machine}. Если та машина ещё работает, в этой папке она работать перестанет.`,
  },
  banner: {
    config: (error: string) => `Настройки не применены, работают последние исправные: ${error}`,
    stale: 'Данные устарели: нет связи с сервером, переподключаюсь.',
    usageUnread: (reason: string | null) =>
      `Лимиты из /usage не читаются — показаны последние из statusline, CLI мог поменять формат. Причина: ${reason}`,
    usageOff: (reason: string | null) =>
      `Опрос /usage выключен до перезапуска службы: ответ похож на ход модели, а он тратит квоту. Причина: ${reason}`,
    limitHold: (at: string) => `Лимит исчерпан — следующая задача запустится после сброса в ${at}.`,
    modelHold: (model: string, at: string | null) =>
      at === null
        ? `Неделя ${model} исчерпана — следующая задача запустится, когда неделя откроется; время сброса неизвестно.`
        : `Неделя ${model} исчерпана — следующая задача запустится после сброса в ${at}.`,
    ciHold: (commit: string, since: string) => `Ждёт CI на main: ${commit} с ${since} — следующая задача запустится, когда он позеленеет.`,
    checkHold: (commit: string, since: string) => `Проверяет main на ${commit} с ${since} в папке следующей задачи — задача запустится, когда проверка пройдёт.`,
    afterGreenHold: (commit: string, since: string) => `Выполняет команды после зелёного main на ${commit} с ${since} — следующая задача запустится, когда они закончатся.`,
    remoteFixHold: (commit: string, since: string, project: string) =>
      `main общего remote красный на ${commit}; его с ${since} чинит ${project} — следующая задача запустится, когда починка позеленеет.`,
    gateway: (error: string) => `Цепочки ждут: шлюз MCP не работает — ${error}`,
    closingHold: (task: string) => `${task} готова — следующая задача запустится, когда её сессия закончит ход и папку уберут.`,
    landingHold: (task: string) => `${task} разбирает конфликт посадки в основную ветку — следующая задача запустится, когда она сядет.`,
    remoteHold: (task: string) => `${task} ждёт remote, чтобы запушить основную ветку, — закроется, когда пуш пройдёт.`,
    closeUnpushed: 'Закрыть без пуша',
    closeUnpushedTip: 'Задача закроется сейчас, пуш повторит следующая синхронизация основной ветки.',
    gatewayHold: 'Следующая задача ждёт шлюз MCP: он не работает, почему — в плашке выше.',
    packagesHold: (packages: string) => `Следующая задача ждёт пакеты: ${packages} — запустится, когда они ответят.`,
    packagesSilentHold: (packages: string) =>
      `Следующая задача ждёт пакеты: ${packages}. Их спросят снова через полминуты, потом всё реже, до раза в час; проверьте их команду и настройки.`,
    machineGatewayHold: (machine: string) => `Следующая задача ждёт шлюз MCP машины ${machine}: он там не работает.`,
    machinePackagesHold: (machine: string, packages: string | null) =>
      packages === null ? `Следующая задача ждёт пакеты машины ${machine}: они там не готовы.`
        : `Следующая задача ждёт пакеты машины ${machine}: ${packages} — запустится, когда они там ответят.`,
    configKeptVersion: 'В файле',
    configOtherVersion: 'Другая',
    configEmpty: '(пусто)',
    configKeep: 'Оставить эту',
    configTakeOther: 'Взять другую',
  },
  limits: {
    fiveHour: '5 часов',
    fiveHourTitle: 'Лимит 5 часов',
    week: 'Неделя',
    weekTitle: 'Недельный лимит',
    month: 'Месяц',
    monthTitle: 'Месячный лимит',
    short: { fiveHour: '5 ч', sevenDay: 'нед.', month: 'мес.' },
    modelWeek: (model: string) => `Неделя ${model}`,
    modelWeekTitle: (model: string) => `Недельный лимит ${model}`,
    sources: { usage: 'по /usage', statusline: 'по statusline', sdk: 'по SDK-сессии', api: 'по API провайдера' },
    origins: { usage: '/usage', statusline: 'statusline', sdk: 'SDK-сессия', api: 'API провайдера' },
    facts: { resets: 'Сброс через', left: 'Осталось', used: 'Использовано', spent: 'Потрачено за месяц', free: 'Свободно', source: 'Источник' },
    spentMonth: (count: string) => `потрачено ${count}, остаток неизвестен`,
    spentShort: (count: string) => `потр. ${count}`,
    leftUnknown: (count: string) => `${count}, остаток неизвестен`,
    notGiven: 'не сообщено',
    noData: 'нет данных',
    left: (count: number) => `осталось ${count}`,
    used: (count: number | string) => `использовано ${count}`,
    usedShort: (count: number | string) => `исп. ${count}`,
    usedOf: (count: number | string, limit: number | string) => `${count} из ${limit}`,
    empty: (title: string) => `${title}: нет данных`,
    updated: (source: string, ago: string) => `${source}, ${ago}`,
    outdated: (ago: string) => `Прочитаны ${ago}, после перезапуска не проверены`,
  },
  status: {
    levels: { ok: 'всё работает', warn: 'есть предупреждения', error: 'есть сбои', off: 'нет данных' },
    heading: 'Состояние',
    trim: 'Убрать лишние инструменты',
    trimHint:
      'Сессии цепочки запускаются без навыков и плагинов claude.ai, а навыки из «Скрытых навыков» ниже доступны только через /имя. Файлы настроек не меняются. Действует со следующего запуска.',
    unattended: 'Без присмотра',
    unattendedSub: 'Сессии решают сами',
    unattendedOn: 'Включён режим без присмотра: сессии не задают вопросов',
    unattendedHint:
      'Когда отвечать некому, например ночью. Сессии не задают вопросов: задачу с вопросом коммитят в её ветку без слияния, вопрос оставляют в задаче и переводят её в Backlog. Сессию, которая молчит и не дошла до Done, цепочка пропускает; сколько ждать, задаётся в настройках.',
  },
  system: {
    server: 'Сервер Even Keel',
    live: 'на связи',
    connecting: 'подключение',
    lost: 'нет связи',
    staleDetail: 'Данные на странице устарели, переподключаюсь.',
    off: 'выключен',
    lastOk: (ago: string) => `последний успешный опрос ${ago}`,
    limits: 'Лимиты',
    usageLive: 'прочитаны',
    usageWaiting: 'ждут первого чтения',
    usageStale: 'нет данных, берутся из сессий',
    usageUnread: 'не читаются, берутся из сессий',
    usageOff: 'не читаются до перезапуска',
    config: 'Настройки',
    configOk: 'применены',
    configBroken: 'не применены',
    tally: 'Статистика (Tally)',
    tallyUnchosen: 'не настроена',
    tallyWaiting: 'ждёт первого прохода',
    tallyOk: 'собрана',
    tallyFailed: 'последний проход с ошибкой',
    tallyHalted: 'остановлена до перезапуска',
    tallyIdle: 'не собирается',
    tallyLog: 'Причина — в логе службы.',
    hulyClient: 'Клиент Huly',
    hulyInstalling: 'устанавливается',
    hulyFailed: 'не установлен',
    builtin: 'Встроенный трекер',
  },
  statusPage: {
    title: 'Состояние',
    hint: 'От чего зависит Even Keel: его сервер, чтение лимитов, настройки, статистика и каждое подключение к трекеру — по одному на используемый профиль трекера.',
    allFine: 'Всё в порядке',
    problems: counted('проблема', 'проблемы', 'проблем'),
    connections: 'Подключения',
    addProject: 'Добавить проект',
    noProjects: 'Ни один проект не читает этот профиль.',
    builtinReady: 'база доступна',
    builtinNoProjects: 'Ни один проект пока не идёт на встроенном трекере.',
    openTasks: counted('открытая задача', 'открытые задачи', 'открытых задач'),
    polled: (ago: string) => `опрос ${ago}`,
    lastAnswer: (ago: string) => `последний ответ ${ago}`,
    neverAnswered: 'ещё не отвечал',
    trackerProblem: {
      denied: 'Трекер не принял ключ: он отозван или истёк.',
      timeout: 'Трекер не ответил вовремя.',
      unreachable: 'Адрес трекера недоступен.',
      other: 'Трекер ответил ошибкой.',
    },
    readers: 'Проекты, которые он читает',
    readAgo: (ago: string) => `прочитан ${ago}`,
    notRead: 'ещё не читался',
    staleHint: 'Задачи читаются каждые 30 секунд; проект, не прочитанный дольше 3 минут, подсвечивается.',
    check: 'Проверить',
    checkHint: 'Прочитать трекер сейчас',
    openProfile: 'Открыть профиль',
    feedOf: (project: string) => `Источник задач проекта ${project}`,
    open: 'Открыть страницу состояния',
  },
  queue: {
    title: 'Очередь цепочек',
    row: 'Цепочки',
    toggle: (names: string[], queued: number) =>
      `${names.length === 0 ? 'Ни одна цепочка не идёт' : `Цепочки: ${names.join(', ')}`}${queued > 0 ? `; в очереди: ${queued}` : ''}`,
    now: 'Сейчас',
    idle: 'Ни одна цепочка не идёт.',
    heading: 'Очередь',
    dragHint: 'Порядок меняется перетаскиванием за ⠿ или стрелками на нём.',
    priority: (priority: number) => `приоритет ${priority}`,
    priorityHint: 'Проект с большим приоритетом стоит выше при любом перетаскивании: оно меняет порядок только между равными. Приоритет задаётся в настройках проекта.',
    move: (project: string) => `Переставить ${project}: стрелки вверх и вниз`,
    remove: (project: string) => `Убрать ${project} из очереди`,
    removeTitle: 'Убрать из очереди',
    noTasks: 'Открытых задач нет',
  },
  chainStatus: {
    running: 'идёт',
    paused: 'пауза',
    queued: 'в очереди',
    awaiting: 'ждёт задач',
    idle: 'не запущена',
    position: (position: number) => `Место в очереди: ${position}`,
    waiting: 'ждёт',
    held: { slot: 'нет слота', folder: 'папка занята', remote: 'не запушено', packages: 'сбой пакетов', machinePackages: 'сбой пакетов' },
    limitsCheck: (when: string) => `опрос лимитов ${when}`,
    check: (when: string) => `опрос ${when}`,
    checkTight: (when: string) => `о. ${when}`,
    waitsFor: (what: string) => `Ждёт: ${what}`,
    waitFor: { landing: 'посадка', remote: 'remote', closing: 'закрытие', ci: 'main', limits: 'опрос лимитов', limit: 'лимит', model: 'неделя модели', gateway: 'шлюз MCP', packages: 'пакеты', machinePackages: 'пакеты машины', slot: 'слот', folder: 'папка' },
  },
  lamp: {
    done: 'готово',
    working: 'в работе',
    waiting: 'ждёт ответа',
    handoff: 'оборвана на передаче: контрольную точку никто не подхватил',
    stopped: 'сессия остановилась, задача открыта',
    error: 'ошибка',
    limit: 'упёрлась в лимит',
    finished: 'сессия завершена',
    ahead: 'впереди',
    backlog: 'в бэклоге, вне цепочки',
    canceled: 'отменена',
    fixed: 'починка main завершена',
    unknown: 'неизвестна: трекер эту задачу не отдал',
  },
  ci: ciRu,
  chats: chatsRu,
  badge: badgeRu,
  stateDb: stateDbRu,
  leaks: leaksRu,
  cache: {
    ttl: { '5m': '5 мин', '30m': '30 мин', '1h': '1 ч' },
    cold: (at: string) => `Кэш промпта остыл в ${at}: следующий ход перечитает весь контекст по цене записи`,
    warm: (at: string, ttl: string) => `Кэш промпта тёплый до ${at}. Срок жизни — ${ttl}, каждый запрос сессии продлевает его заново`,
    coldValue: 'остыл',
    label: (value: string) => `кэш ${value}`,
  },
  context: {
    of: (tokens: string, window: string, percent: number) => `${tokens} из ${window} (${percent}%)`,
    label: 'Заполнение контекста',
  },
  account: accountRu,
  addAccount,
  notFound: {
    title: 'Лестница привела не туда.',
    page: 'Такой страницы здесь нет.',
    project: (key: string) => `Проекта ${key} нет в настройках.`,
    back: 'Наверх — вот сюда.',
  },
  home: {
    addFirst: 'Добавить проект',
    another: 'Ещё одну',
    memes: {
      self: ['Even Keel: мемы про вайбкодеров...', ' Написано вайбкодером?!', ' Мда.'],
      peak: (day: string, count: number) => [`${day}: ${launches(count)}.`, ' Ты вообще спал?'],
      favorite: (project: string, count: number, total: number) => [`${count} из ${launchesGenitive(total)} — ${project}.`, ' Любимчик, да?'],
      questions: (count: number) => [
        `${count} ${forms('вопрос', 'вопроса', 'вопросов')(count)} ${forms('ждёт', 'ждут', 'ждут')(count)} ответа.`,
        ' Они не обидятся.',
        ' Наверное.',
      ],
      limit: (percent: number) => [`${percent}% пятичасового лимита.`, ' Притормозить?', ' Не, не слышал.'],
    },
  },
  wizard: wizardRU,
  project: projectRU,
  tools: toolsRU,
  packages: packagesRU,
  settings: settingsRU,
  shared: sharedRu,
  dictation: dictationRu,
  signIn: signInRu,
  /** The arrows of `Pager` and the place in a list whose length is known. */
  pager: {
    newer: 'Новее',
    older: 'Старше',
    range: (from: number, to: number, total: number) => `${from}–${to} из ${total}`,
    first: 'Первая страница',
    previous: 'Предыдущая страница',
    next: 'Следующая страница',
    last: 'Последняя страница',
  },
  /** The block under a long list that is no table (`ui/ListFoot.tsx`). */
  listFoot: {
    collapse: 'Свернуть',
    more: (next: number | null) => (next === null ? 'Показать ещё' : `Показать ещё ${next}`),
    hidden: (left: number) => `Не показано: ${left}`,
  },
  /** The shared table (`ui/DataTable.tsx`). */
  table: {
    find: 'Поиск',
    none: 'Ничего не нашлось',
    pages: 'Страницы таблицы',
    size: 'Строк на странице',
    sortBy: 'Сортировать по',
    descending: 'По убыванию',
    ascending: 'По возрастанию',
    actions: 'Действия',
  },
  secrets: {
    variable: (name: string) => `В .env: ${name}.`,
    outerHint: 'Задано в окружении самой службы, а не в .env, и перекрывает файл: меняйте там.',
    unset: 'не задан',
    kept: 'задан — пустое оставит его',
    save: 'Сохранить',
    remove: 'Удалить',
    token: 'Ключ владельца',
    tokenSet: 'задан в .env хаба — введите новый, чтобы заменить',
    tokenHint:
      'Первый вход на устройстве и путь обратно, если потеряны все passkey; скрипты шлют его как Authorization: Bearer. От 16 символов. Смена ключа выходит на всех устройствах, вошедших ключом; passkey остаются. Пока служба слушает не только localhost, ключ не удалить.',
    classifier: 'Классификатор отрезков',
    classifierHint: 'Tally раскладывает отрезки сессий по видам моделью за OpenAI-совместимым адресом, например LiteLLM. Без адреса или ключа классификатор пропускается.',
    llmUrl: 'Адрес',
    llmUrlHint: 'OpenAI-совместимый. Пусто — классификатор выключен.',
    llmKey: 'Ключ',
    llmKeyHint: 'Пустое поле оставляет сохранённый.',
    llmModel: 'Модель',
    llmModelHint: 'Пусто — модель по умолчанию.',
    llmModelDefault: 'по умолчанию',
    pending: 'Удалённый ключ пока доходит до новых сессий: демон глобальной папки перезапустится, когда завершатся её живые сессии.',
    purpose: {
      HULY_URL: 'Адрес сервера Huly',
      HULY_WORKSPACE: 'Рабочее пространство Huly',
      HULY_TOKEN: 'Токен Huly',
      HULY_EMAIL: 'Почта для входа в Huly',
      HULY_PASSWORD: 'Пароль для входа в Huly',
      GITHUB_TOKEN: 'Токен GitHub: задачи (Issues), CI и pull requests',
      LINEAR_TOKEN: 'Личный ключ API Linear',
      GITLAB_URL: 'Адрес сервера GitLab',
      GITLAB_TOKEN: 'Токен доступа GitLab',
      JIRA_URL: 'Адрес сайта Jira',
      JIRA_EMAIL: 'Почта учётки Atlassian',
      JIRA_TOKEN: 'API-токен Atlassian',
      FORGEJO_TOKEN: 'Токен Forgejo',
      FORGEJO_URL: 'Адрес сервера Forgejo',
    } as Record<string, string>,
  },
  profiles: profilesRu,
  demo: demoRu,
  creation: creationRu,
  transfer: transferRu,
  components: componentsRu,
  labels: labelsRu,
  milestones: milestonesRu,
  launch: launchRu,
  machines: machinesRu,
  pool: poolRu,
  machinePage: machinePageRu,
  machinePanel: machinePanelRu,
  basement: {
    tapes: ['ОСТОРОЖНО', 'НЕ ВХОДИТЬ', 'ИДУТ РАБОТЫ', 'ПРОХОД ЗАКРЫТ'],
    stats: ['Что ты тут забыл?', 'Мы ещё работаем над страницей, не мешай!'],
    tools: ['Инструменты дальше не выдаём.', 'Кладовщик на обеде — приходи после сброса лимита.'],
  },
  strip: {
    label: (project: string, days: number) => `Расход ${project} за ${days} дней`,
    cost: 'Деньги',
    limit: 'В недельных лимитах',
    noLimit: 'нет данных: доля лимита за эти 30 дней неизвестна',
    since: (day: string) => ` с ${day}`,
    sessions: 'Сессии',
    median: 'Медианная задача',
    medianTip: (count: number, days: number) =>
      `По ${count} ${forms('закрытой задаче', 'закрытым задачам', 'закрытым задачам')(count)} с расходом за ${days} дней: медиана цены и медиана активного времени, каждая сама по себе`,
    top: 'Самые дорогие задачи',
    open: 'Открыть статистику проекта',
    spark: (label: string) => `${label}, по дням`,
  },
  session: sessionRu,
  changelog: {
    button: 'Черновик changelog по вехе',
    title: 'Changelog',
    section: (milestone: string) => `Changelog вехи ${milestone}`,
    writing: 'Агент пишет черновик по закрытым задачам вехи — это займёт минуту-другую.',
    counts: (done: number, open: number) =>
      open === 0 ? `По ${tasks(done)} в Done.` : `По ${tasks(done)} в Done; ещё открыто: ${tasks(open)} — в черновик не вошли.`,
    working: 'Агент меняет раздел — это займёт минуту-другую.',
    opening: 'Смотрю задачи вехи и файл changelog…',
    startCounts: (done: number, open: number) => (open === 0 ? `В Done: ${tasks(done)}.` : `В Done: ${tasks(done)}; ещё открыто: ${tasks(open)}.`),
    inFile: (file: string) => `Раздел вехи сейчас в ${file} — черновик начнётся с него`,
    noSection: (file: string) => `В ${file} раздела этой вехи пока нет`,
    none: (done: number): string => (done === 0 ? 'Черновика ещё нет.' : 'Черновика ещё нет: агент напишет его по задачам в Done, когда нажмёшь «Написать черновик».'),
    noDone: 'В вехе нет задач в Done — черновик писать не из чего',
    draft: 'Написать черновик',
    look: 'Вид раздела',
    preview: 'Превью',
    markdown: 'Markdown',
    at: (number: number, moment: string) => `Версия ${number}, ${moment}`,
    written: (file: string, commit: string) => (commit === '' ? `Уже в ${file}` : `Записан в ${file}, коммит ${commit}`),
    released: (tag: string) => `Выпущено как ${tag}: раздел заморожен, новые задачи пойдут в следующий.`,
    releasedIn: (file: string) => `Выпущенный раздел, как он сейчас в ${file}`,
    releasedGone: (file: string) => `В ${file} нет раздела этого выпуска`,
    releasedNone: (tag: string) => `Раздел вышел с тегом ${tag}.`,
    instruction: (text: string) => `Правка: «${text}»`,
    edit: 'Что поменять',
    editHint: 'Что и как поменять — Enter отправляет, Shift+Enter — новая строка',
    add: (n: number) => `Дописать ${n}`,
    addTip: 'Вписать в раздел задачи, закрытые после этой версии, остальное не трогать',
    addFrozenTip: 'Записать задачи, закрытые с тех пор, в новый раздел следующего патча, над выпущенным',
    again: 'Написать заново',
    copy: 'Копировать',
    copied: 'Скопировано',
    write: 'Записать',
    writeTip: (file: string) => `Положить раздел в ${file} и закоммитить в главную ветку`,
    since: (n: number) => `+${n} после записи`,
    sinceTip: 'Закрытые задачи вехи, появившиеся после последней записи ченджлога',
    tokens: (amount: string) => `${amount} токенов`,
    spentAll: (total: string) => `всего ${total}`,
    spendAccount: 'Аккаунт',
    spendModel: 'Модель',
    spendTime: 'Время',
    tokensDetail: (input: string, output: string, cacheRead: string, cacheWrite: string) =>
      `Токены: ${input} на вход, ${output} на выход, ${cacheRead} из кэша, ${cacheWrite} в кэш`,
    paidByLimits: 'Списано с 5-часового и недельного лимитов аккаунта; доллары — по ценам API.',
    paidByLimitsNoCost: 'Списано с лимитов аккаунта; этот агент не считает стоимость, только токены.',
    paidByKey: 'Оплачено с баланса API-ключа аккаунта.',
    spentTotal: (turns: number, total: string, unpriced: number) =>
      `Все версии вехи: ${counted('ход', 'хода', 'ходов')(turns)}, ${total}${unpriced > 0 ? `, ещё ${unpriced} без стоимости` : ''}`,
    notInStats: 'Эти ходы не оставляют транскрипта, поэтому /stats их не видит.',
  },
  chain: chainRU,
  help: helpRu,
  card: cardRU,
  setup: setupRU,
  tally: {
    title: 'Статистика сессий',
    stepStats: 'Статистика',
    stepConnection: 'Подключение',
    lead: 'Tally собирает статистику сессий цепочки: сколько стоит задача, где уходят токены, что поменялось после правки правил. Она необязательна — Even Keel работает и без неё.',
    preview: 'Страница статистики: расход по дням, задачи и модели',
    facts: [
      'Что собирается: каждые 5 минут — транскрипты сессий: токены, стоимость, модели, ходы, команды, файлы правил и сырые строки.',
      'Где хранится: во встроенной базе в папке состояния Even Keel или в вашей базе Postgres. Никуда больше не уходит.',
      'Сколько места: около трети объёма транскриптов. На живой установке — 1,13 ГБ базы при 3,1 ГБ транскриптов, из них 944 МБ — сырые строки.',
      'Пока вы не выбрали, ничего не ставится и не собирается. Выбор меняется в любой момент в Настройках → Статистика; выключение данные не удаляет.',
    ],
    modes: { off: 'Без статистики', local: 'Локальная база', server: 'Своя база Postgres' },
    modeHints: {
      off: 'Сборщик не работает, база не создаётся. Остальное Even Keel работает как обычно.',
      local: 'Встроенная PGlite в папке состояния Even Keel. Ничего ставить не нужно.',
      server: 'Ваш PostgreSQL: адрес, база и два пользователя — читатель и писатель. Соединение проверяется перед сохранением.',
    },
    current: 'сейчас',
    host: 'Адрес',
    port: 'Порт',
    database: 'База',
    readerPassword: 'Пароль читателя (tally_reader)',
    writerPassword: 'Пароль писателя (tally_writer)',
    passwordKept: 'задан — пусто оставит его',
    save: 'Проверить и сохранить',
    apply: 'Применить',
    back: 'Назад',
    where: 'Куда пишется статистика',
    whereHint: 'Применяется сразу, без перезапуска. Выключение не удаляет данные и не стирает параметры подключения.',
  },
  stats: statsRU,
}

export type Messages = typeof ru
import { projectNoticesRu } from './project-notices-ru.js'
