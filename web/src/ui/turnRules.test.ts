import { describe, expect, it } from 'vitest'
import { turnSpots, turnStripRuleOk } from './turnRules.js'

const lines = (jsx: string) => turnSpots('x.tsx', `const x = (\n${jsx}\n)`).map((spot) => spot.line)

describe('turnSpots', () => {
  it('refuses a pair of ‹ › outside a turning strip', () => {
    expect(lines(`<div className="bar">
      <button onClick={a}>‹</button>
      <span>1 of 3</span>
      <button onClick={b}>
        ›
      </button>
    </div>`)).toEqual([3, 5])
  })

  it('lets through a pair inside a strip, however deep', () => {
    expect(lines(`<nav className={\`pager turn-strip\${touch ? ' pager--touch' : ''}\`}>
      <span><button onClick={a}>‹</button><button onClick={b}>›</button></span>
    </nav>`)).toEqual([])
  })

  it('lets through a button that carries the class itself', () => {
    expect(lines(`<>
      <button className="side turn-strip" onClick={a}><PrevIcon /></button>
      <button className="side turn-strip" onClick={b}><NextIcon /></button>
    </>`)).toEqual([])
  })

  it('knows the arrow icons of a tool button and the − and + of a step', () => {
    expect(lines(`<div>
      <Tool onClick={a}><PrevIcon /></Tool>
      <Tool onClick={b}><NextIcon /></Tool>
    </div>`)).toEqual([3, 4])
    expect(lines(`<div>
      <button onClick={a}>−</button>
      <button onClick={b}>+</button>
    </div>`)).toEqual([3, 4])
  })

  it('knows a pair by its labels, whatever it draws', () => {
    expect(lines(`<span>
      <button aria-label={t.chat.previous} onClick={a}><ChevronIcon /></button>
      <button aria-label={t.chat.nextQuestion} onClick={b}><ChevronIcon /></button>
    </span>`)).toEqual([3, 4])
  })

  it('leaves alone an arrow of one direction: a way back or into a row', () => {
    expect(lines(`<div>
      <button onClick={a}><PrevIcon /></button>
      <button onClick={b}><span>Open</span><NextIcon /></button>
    </div>`)).toEqual([])
  })

  it('leaves alone an arrow that is pressed by nothing', () => {
    expect(lines(`<p><span>‹</span><span>›</span></p>`)).toEqual([])
  })
})

describe('turnStripRuleOk', () => {
  it('wants both properties: Safari knows only the prefixed one', () => {
    expect(turnStripRuleOk('.turn-strip { -webkit-user-select: none; user-select: none; }')).toBe(true)
    expect(turnStripRuleOk('.turn-strip { user-select: none; }')).toBe(false)
    expect(turnStripRuleOk('.other { -webkit-user-select: none; user-select: none; }')).toBe(false)
  })
})
