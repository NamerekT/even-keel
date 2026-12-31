import type { OpenCodeMovePlace } from '../../../src/opencode/move-places.js'
import { language } from '../i18n/index.js'

type Blocker = NonNullable<OpenCodeMovePlace['blocker']>
type State = OpenCodeMovePlace['state']

export const openCodeMoveText = () => language === 'ru' ? {
  move: 'Перейти на OpenCode 2',
  title: 'Переход на OpenCode 2',
  changes: [
    'Новые сессии пойдут на OpenCode 2.',
    'История и входы в папках аккаунтов переедут. Вернуться назад нельзя.',
    'Ваши плагины для OpenCode 1 на второй версии не работают.',
  ],
  places: 'Где стоит OpenCode 1',
  none: 'OpenCode 1 нигде не остался.',
  thisComputer: 'Этот компьютер',
  offline: 'Нет связи. Переведите, когда машина вернётся.',
  states: {
    ready: 'Готово к переходу',
    waiting: 'Ждём конца идущих ходов',
    copying: 'Копируем историю',
    installing: 'Ставим OpenCode 2',
    done: 'Переведено',
    failed: 'Не переведено',
  } satisfies Record<State, string>,
  blockers: {
    bin: 'Для Even Keel указан свой файл OpenCode, и запускается именно он. Обновите этот файл сами.',
    notNpm: 'Этот OpenCode поставлен не через npm. Удалите его так же, как ставили, затем выполните вторую команду.',
    notWritable: 'Even Keel не может писать в общую папку npm. Выполните команды сами с нужными правами.',
    oldBuild: 'Сначала обновите Even Keel на этой машине: эта версия не умеет переводить OpenCode.',
  } satisfies Record<Blocker, string>,
  binTip: 'Файл задан переменной окружения службы EVEN_KEEL_OPENCODE_BIN.',
  commands: 'Команды, которые выполнит Even Keel:',
  byHand: 'Выполните сами:',
  keep: 'Или оставьте свой OpenCode как есть: сессии пойдут на проверенную копию Even Keel.',
  keeping: 'Сессии уже идут на копии Even Keel. Свой OpenCode можно не переводить.',
  guide: 'Подробнее в руководстве',
  start: 'Перевести',
} : {
  move: 'Move to OpenCode 2',
  title: 'Move to OpenCode 2',
  changes: [
    'New sessions run on OpenCode 2.',
    'The history and sign-ins in the account folders move over. There is no way back.',
    'Your plugins made for OpenCode 1 do not work on version 2.',
  ],
  places: 'Where OpenCode 1 is installed',
  none: 'OpenCode 1 is left nowhere.',
  thisComputer: 'This computer',
  offline: 'Off the link. Move it when the machine is back.',
  states: {
    ready: 'Ready to move',
    waiting: 'Waiting for the running turns to end',
    copying: 'Copying the history',
    installing: 'Installing OpenCode 2',
    done: 'Moved',
    failed: 'Not moved',
  } satisfies Record<State, string>,
  blockers: {
    bin: 'Even Keel is given an OpenCode file of your own and runs that one. Update it yourself.',
    notNpm: 'This OpenCode was not installed with npm. Remove it the way it was installed, then run the second command.',
    notWritable: 'Even Keel cannot write to npm\'s global folder. Run the commands yourself with the rights to it.',
    oldBuild: 'Update Even Keel on this machine first: its version cannot move OpenCode.',
  } satisfies Record<Blocker, string>,
  binTip: 'The file is named by the service\'s environment variable EVEN_KEEL_OPENCODE_BIN.',
  commands: 'The commands Even Keel will run:',
  byHand: 'Run them yourself:',
  keep: 'Or keep your OpenCode as it is: sessions then run on Even Keel\'s checked copy.',
  keeping: 'Sessions already run on Even Keel\'s copy. Your own OpenCode can stay as it is.',
  guide: 'Read about it in the guide',
  start: 'Move',
}
