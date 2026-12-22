/**
 * Remembers the own properties of every node prototype of the page (`Node`, `HTMLElement`, `HTMLDivElement`…) and
 * returns what puts them back: a property added since goes, one replaced or deleted returns. Nothing without a page.
 */
export function keepDomPrototypes(): () => void {
  const kept = nodePrototypes().map((prototype) => ({ prototype, own: Object.getOwnPropertyDescriptors(prototype) as Descriptors }))
  return () => {
    for (const { prototype, own } of kept) {
      for (const name of Reflect.ownKeys(prototype)) if (!Object.hasOwn(own, name)) Reflect.deleteProperty(prototype, name)
      for (const name of Reflect.ownKeys(own)) {
        if (!same(Object.getOwnPropertyDescriptor(prototype, name), own[name]!)) Object.defineProperty(prototype, name, own[name]!)
      }
    }
  }
}

type Descriptors = Record<PropertyKey, PropertyDescriptor>

function nodePrototypes(): object[] {
  const node = (globalThis as { Node?: { prototype: object } }).Node?.prototype
  if (!node) return []
  const found = new Set<object>([node])
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    // Only the classes: reading the other globals would wake their lazy getters.
    if (!/^[A-Z]/.test(name)) continue
    const prototype = (globalThis as unknown as Record<string, { prototype?: unknown } | undefined>)[name]?.prototype
    if (typeof prototype === 'object' && prototype && Object.prototype.isPrototypeOf.call(node, prototype)) found.add(prototype)
  }
  return [...found]
}

const same = (now: PropertyDescriptor | undefined, kept: PropertyDescriptor) =>
  now !== undefined && now.value === kept.value && now.get === kept.get && now.set === kept.set
