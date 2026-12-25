import { localized } from './index.js'

/** A list field as tags with one field that finds and adds (`TagList`). */
export const tagListTexts = localized((language) =>
  language === 'ru'
    ? {
        showAll: (count: number) => `Показать все ${count}`,
        more: (count: number) => `ещё ${count}`,
        showLess: 'Свернуть',
        nothing: 'Ничего похожего в списке',
        already: 'Уже есть',
        change: (name: string) => `Изменить ${name}`,
        changeTitle: (name: string) => `${name}: нажмите, чтобы изменить`,
      }
    : {
        showAll: (count: number) => `Show all ${count}`,
        more: (count: number) => `${count} more`,
        showLess: 'Show less',
        nothing: 'Nothing like it in the list',
        already: 'Already here',
        change: (name: string) => `Change ${name}`,
        changeTitle: (name: string) => `${name}: press to change`,
      },
)
