import { describe, expect, it } from 'vitest'
import { cleanDictated, type DictationText } from './clean.js'
import { vocabularyOf, WORDS } from './words.js'

const clean = (text: string, settings: Partial<DictationText> = {}, languages: string[] = ['ru']) =>
  cleanDictated(text, { words: [], fixes: [], fillers: true, ...settings }, languages)

describe('fillers', () => {
  it.each([
    ['Я, э-э, думаю, э-э, что да', 'Я думаю, что да'],
    ['Э-э, запусти тесты', 'Запусти тесты'],
    ['Эм… запусти тесты', 'Запусти тесты'],
    ['запусти тесты, э-э-э', 'запусти тесты'],
    ['Запусти тесты, мм.', 'Запусти тесты.'],
    ['Готово. Э-э. Дальше', 'Готово. Дальше'],
    ['Привет, э-э, как дела?', 'Привет, как дела?'],
    ['um, run the uh tests', 'run the tests'],
    ['Um. Run it, uh, again', 'Run it again'],
    ['Das ist, äh, gut', 'Das ist gut'],
    ['ähm, noch einmal', 'noch einmal'],
  ])('%s', (said, written) => expect(clean(said)).toBe(written))

  it('leaves nothing of a phrase that was only a filler', () => {
    for (const said of ['Э-э.', 'эм', ' Uh… ', 'э-э, э-э']) expect(clean(said)).toBe('')
  })

  it('keeps words that only look like fillers, and the person\'s own ones', () => {
    for (const said of ['ну короче типа да', 'эмоции и мода', 'um-Zug the umbrella', 'ширина 5 мм', 'er kommt']) expect(clean(said)).toBe(said)
  })

  it('keeps the German word "um" for a speaker of German, unless it is set off', () => {
    expect(clean('um fünf Uhr', {}, ['de-DE'])).toBe('um fünf Uhr')
    expect(clean('Also, um, gut', {}, ['de'])).toBe('Also gut')
  })

  it('leaves them where the switch is off', () => {
    expect(clean('Э-э, да', { fillers: false })).toBe('Э-э, да')
  })

  it('grows with the open phrase without taking back the words written', () => {
    expect(clean('Я')).toBe('Я')
    expect(clean('Я, э-э')).toBe('Я')
    expect(clean('Я, э-э, думаю')).toBe('Я думаю')
  })
})

describe('fixes', () => {
  const fixes: DictationText['fixes'] = [['OpenCart', 'OpenCode'], ['work tree', 'worktree'], ['ПХП', 'OpenCode']]

  it.each([
    ['opencart 2 запущен', 'OpenCode 2 запущен'],
    ['запусти OPENCART.', 'запусти OpenCode.'],
    ['в пхп 2 и дальше', 'в OpenCode 2 и дальше'],
    ['a new work  tree, please', 'a new worktree, please'],
  ])('%s', (said, written) => expect(clean(said, { fixes })).toBe(written))

  it('changes whole words only', () => {
    expect(clean('OpenCarts, myOpenCart and open-cart', { fixes })).toBe('OpenCarts, myOpenCart and open-cart')
    expect(clean('пхпшный', { fixes })).toBe('пхпшный')
  })

  it('does not fix what a fix has written, and takes the longer phrase first', () => {
    expect(clean('a b', { fixes: [['a', 'b'], ['b', 'c'], ['a b', 'd']] })).toBe('d')
    expect(clean('a', { fixes: [['a', 'b'], ['b', 'c']] })).toBe('b')
  })

  it('finds a phrase once the filler inside it is gone, and writes signs as they are', () => {
    expect(clean('work, э-э, tree', { fixes })).toBe('worktree')
    expect(clean('си плюс', { fixes: [['си плюс', 'C++ $&']] })).toBe('C++ $&')
  })
})

describe('the words to expect', () => {
  it('adds the page\'s and the person\'s own to the built-in ones, once each', () => {
    const all = vocabularyOf(['Demo Shop', 'worktree'], ['Acme', ' ', 'Demo Shop'])
    expect(all).toEqual([...WORDS, 'Demo Shop', 'Acme'])
  })
})
