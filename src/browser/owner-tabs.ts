import type { OpenTab } from './live.js'
import type { Tab } from './tab.js'

/** The open tabs of one task or chat by their names, told to whoever watches one of them (BTN-2390). */
export class OwnerTabs extends Map<string, Tab> {
  private readonly listeners = new Set<() => void>()
  /** The names of the tabs the person closed: the agent hears it was them. */
  private readonly closed = new Set<string>()

  override set(name: string, tab: Tab): this {
    super.set(name, tab)
    this.closed.delete(name)
    this.changed()
    return this
  }

  override delete(name: string): boolean {
    const there = super.delete(name)
    if (there) {
      for (const tab of this.values()) tab.person.roomAgain()
      this.changed()
    }
    return there
  }

  list(): OpenTab[] {
    return [...this.values()].map(({ id, name, openedBy, person, page }) => ({ id, name, opener: openedBy, label: person.label, url: page.url() }))
  }

  closedByPerson(name: string): void {
    this.closed.add(name)
  }

  wasClosedByPerson(name: string): boolean {
    return this.closed.has(name)
  }

  /** Tells every change of the list; the returned function ends it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const each of [...this.listeners]) each()
  }
}
