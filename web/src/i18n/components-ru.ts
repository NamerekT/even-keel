import { plural } from './plural.js'

/** The "Components" tab of the built-in tracker's window, its editor and its deletion (BTN-1288). */
export const componentsRu = {
  tab: 'Компоненты',
  title: 'Компоненты',
  hint: 'Часть проекта, к которой относится задача. У задачи не больше одного компонента. Машины компонента: его задачи идут только на них. На порядок цепочки компоненты не влияют: его задают связи и вехи.',
  add: '+ Новый компонент',
  name: 'Компонент',
  description: 'Описание',
  open: 'Открыто',
  total: 'Всего',
  fresh: 'новый',
  none: '—',
  empty: 'Компонентов пока нет. Создайте первый — задачи можно будет относить к нему с карточки.',
  loading: 'Читаю компоненты…',
  edit: (name: string) => `Изменить компонент ${name}`,
  editTitle: (name: string) => `Компонент ${name}`,
  newTitle: 'Новый компонент',
  nameField: 'Название',
  descriptionField: 'Описание',
  markdown: 'Markdown',
  openCount: 'Открытых',
  closedCount: 'Закрытых',
  created: 'Создан',
  cancel: 'Отмена',
  save: 'Сохранить',
  create: 'Создать',
  close: 'Закрыть',
  remove: 'Удалить компонент',
  removeTitle: (name: string) => `Удалить компонент «${name}»?`,
  removeWhere: 'Куда перенести задачи компонента?',
  removeHint: 'Переносятся и открытые, и закрытые задачи. В журнале задач старое имя остаётся.',
  moveTo: 'В другой компонент',
  moveToPick: 'Компонент',
  moveNone: 'Без компонента',
  moveNoneNote: 'Задачи останутся без компонента',
  noOther: 'Других компонентов нет',
  machines: 'Машины',
  machinesHint: 'Задачи этого компонента идут только на этих машинах. Свой выбор задачи на её карточке важнее.',
  follow: (follow: number, keep: number) => {
    const moved =
      follow === 0
        ? 'открытых задач не перейдёт'
        : plural('ru', follow, { one: `перейдёт ${follow} открытая задача`, few: `перейдут ${follow} открытые задачи`, other: `перейдут ${follow} открытых задач` })
    const kept = keep === 0 ? '' : `, ${keep} ${plural('ru', keep, { one: 'останется', other: 'останутся' })} при своём выборе`
    return `При сохранении ${moved}${kept}. Начатые задачи остаются там, где идут.`
  },
}
