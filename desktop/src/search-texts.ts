import type { HubStartFailure } from './hub-start.js'
import type { HubSource } from './search.js'

export const searchEn = {
  looking: 'Looking for Even Keel on this computer…',
  title: 'Choose your Even Keel',
  welcome: 'Welcome to Even Keel',
  none: 'There is no Even Keel on this computer yet.',
  noneSoFar: 'Nothing found on this computer so far.',
  again: 'Search again',
  setup: 'Set up a new one',
  setupHint: 'On this computer or in Docker',
  address: 'Enter an address',
  addressHint: 'If yours is on another computer or a server',
  source: {
    installed: 'Installed on this computer',
    here: 'Runs on this computer',
    machine: 'This computer is its machine',
  } satisfies Record<Exclude<HubSource['kind'], 'docker'>, string>,
  tip: {
    installed: ['Runs on this computer, without Docker', 'Starts when you sign in to Windows'],
    here: ['Runs on this computer'],
    machine: ['Runs on another computer', 'This computer does tasks for it'],
    docker: ['Runs in Docker on this computer', 'Starts together with Docker'],
  } satisfies Record<HubSource['kind'], string[]>,
  stoppedTip: ['Stopped, in Docker on this computer', 'Press to start it with its machines'],
  startingTip: ['Starting up, in Docker on this computer', 'Press to open it as soon as it answers'],
  silent: 'Does not answer',
  starting: 'Starting…',
  stopped: 'Stopped',
  notStarted: 'Did not start',
  current: 'open now',
  more: (count: number) => `${count} more`,
  /** Silent and stopped ones together. */
  folded: (count: number) => (count === 1 ? '1 more is not available' : `${count} more are not available`),
  docker: {
    stopped: 'Docker is not running. A hub in it cannot be seen.',
    denied: 'Docker does not let you in. A hub in it cannot be seen, but its address can be entered.',
    failed: 'Docker did not start. Start Docker Desktop yourself, then search again.',
    start: 'Start Docker',
    starting: 'Starting…',
  },
  startFailure: {
    docker: 'Docker is not running, so the hub did not start.',
    port: 'Another program has taken the port of this hub. Close that program and press the hub again.',
    page: 'The hub is started, but its page does not answer yet. Give it a minute and press it again.',
    start: (told: string) => `Docker did not start the hub. It says: ${told}`,
  } satisfies Record<HubStartFailure['why'], unknown>,
}

export const searchRu: typeof searchEn = {
  looking: 'Ищу Even Keel на этом компьютере…',
  title: 'Выбери свой Even Keel',
  welcome: 'Добро пожаловать в Even Keel',
  none: 'На этом компьютере его пока нет.',
  noneSoFar: 'На этом компьютере пока ничего не нашлось.',
  again: 'Искать снова',
  setup: 'Поставить новый',
  setupHint: 'На этом компьютере или в Docker',
  address: 'Ввести адрес',
  addressHint: 'Если твой на другом компьютере или сервере',
  source: {
    installed: 'Стоит на этом компьютере',
    here: 'Работает на этом компьютере',
    machine: 'Этот компьютер — его машина',
  },
  tip: {
    installed: ['Работает на этом компьютере, без Docker', 'Запускается, когда ты входишь в Windows'],
    here: ['Работает на этом компьютере'],
    machine: ['Работает на другом компьютере', 'Этот компьютер делает для него задачи'],
    docker: ['Работает в Docker на этом компьютере', 'Запускается вместе с Docker'],
  },
  stoppedTip: ['Остановлен, в Docker на этом компьютере', 'Нажми, и он запустится вместе со своими машинами'],
  startingTip: ['Запускается, в Docker на этом компьютере', 'Нажми, и он откроется, как только ответит'],
  silent: 'Не отвечает',
  starting: 'Запускается…',
  stopped: 'Остановлен',
  notStarted: 'Не запустился',
  current: 'открыт сейчас',
  more: (count) => `Ещё ${count}`,
  folded: (count) => `Ещё недоступны: ${count}`,
  docker: {
    stopped: 'Docker не запущен. Хаб в нём не виден.',
    denied: 'Docker тебя не пускает. Хаб в нём не виден, но его адрес можно ввести.',
    failed: 'Docker не запустился. Запусти Docker Desktop вручную и поищи снова.',
    start: 'Запустить Docker',
    starting: 'Запускаю…',
  },
  startFailure: {
    docker: 'Docker не запущен, поэтому хаб не запустился.',
    port: 'Порт этого хаба заняла другая программа. Закрой её и нажми на хаб снова.',
    page: 'Хаб запущен, но его страница ещё не отвечает. Подожди минуту и нажми на него снова.',
    start: (told) => `Docker не запустил хаб. Вот что он говорит: ${told}`,
  },
}

export const waysEn = {
  title: 'Where will it work?',
  here: 'On this computer',
  hereHint: 'Starts when you sign in to Windows. The simplest one.',
  docker: 'In Docker',
  dockerHint: 'Apart from your programs. Can run several tasks of a project at once.',
  machine: (hub: string) => `This computer is already a machine of ${hub}`,
  installed: 'Even Keel is here already: the app will open it',
  trouble: { stopped: 'Docker is not running', denied: 'Docker does not let you in' },
}

export const waysRu: typeof waysEn = {
  title: 'Где он будет работать?',
  here: 'На этом компьютере',
  hereHint: 'Запускается, когда ты входишь в Windows. Самый простой способ.',
  docker: 'В Docker',
  dockerHint: 'Отдельно от твоих программ. Может вести несколько задач проекта сразу.',
  machine: (hub) => `Этот компьютер уже машина хаба ${hub}`,
  installed: 'Even Keel уже здесь: приложение его откроет',
  trouble: { stopped: 'Docker не запущен', denied: 'Docker тебя не пускает' },
}
