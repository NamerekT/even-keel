import { localized } from './index.js'

/** A list field as tags with one field that finds and adds (`TagList`). */
export const tagListTexts = localized((language) =>
  language === 'ru'
    ? {
        nothing: 'Ничего похожего в списке',
        already: 'Уже есть',
        change: (name: string) => `Изменить ${name}`,
        changeTitle: (name: string) => `${name}: нажмите, чтобы изменить`,
      }
    : {
        nothing: 'Nothing like it in the list',
        already: 'Already here',
        change: (name: string) => `Change ${name}`,
        changeTitle: (name: string) => `${name}: press to change`,
      },
)
