/** What runs in a page to say where on it a place stands (BTN-2381, `docs/browser/places.md`); in the scope of `FOUND` and `PICKED`. */

const MAX_LINKS = 4
/** Elements beside the way up that are looked at: a list may have a hundred thousand rows. */
const MAX_BESIDE = 2_000
/** How far up from an element the label of its field is looked for. */
const LABEL_STEPS = 3
/** Words that a heading's own block may hold beside it. */
const BESIDE_HEADING_CHARS = 200

/**
 * A heading governs what comes after it beside it, and one inside a block only when the block is there for it: a heading
 * of the card before or of the menu would name a place wrongly, which is worse than no name.
 */
export const WHERE = `
  const HEADS = 'h1, h2, h3, h4, h5, h6, [role=heading]'
  const FIELDS = 'input, textarea, select, [contenteditable]'
  const parentOf = (element) => element.parentElement || element.getRootNode().host || frameOf(element)
  const levelOf = (heading) => Number(heading.getAttribute('aria-level')) || (HEADING.test(heading.localName) ? Number(heading.localName[1]) : 2)
  /** Its words beside the heading, without those of its buttons; no further than there are too many. */
  const besideHeading = (block, heading) => {
    const texts = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    let chars = 0
    while (chars <= ${BESIDE_HEADING_CHARS} && texts.nextNode()) {
      const text = texts.currentNode
      if (!heading.contains(text) && !text.parentElement.closest('style, script, template, ' + PRESSED)) chars += text.data.trim().length
    }
    return chars
  }
  const headingOf = (block, next) => {
    if (block.matches(HEADS)) return block
    if (/^(section|article|aside|nav|main|dialog|form|fieldset|details|li|tr)$/.test(block.localName)) return null
    const inside = block.querySelectorAll(HEADS)
    if (inside.length !== 1) return null
    if (/^(header|hgroup)$/.test(block.localName)) return inside[0]
    if ([...block.querySelectorAll(FIELDS)].some(isField)) return null
    const beside = besideHeading(block, inside[0])
    // Cards in a row look alike, a heading's block and the content under it do not.
    const alike = next !== null && next.localName === block.localName && next.className === block.className
    return beside === 0 || (!alike && beside <= ${BESIDE_HEADING_CHARS}) ? inside[0] : null
  }
  const labelText = (label) => [...label.childNodes].filter((each) => !(each.querySelector && (each.matches(FIELDS) || each.querySelector(FIELDS)))).map((each) => each.textContent).join(' ')
  /** What stands under the field of a search is what it finds, not a part of it. */
  const isSearch = (field) => field !== null && (field.type === 'search' || field.getAttribute('role') === 'searchbox')
  /** The label of the only field in the block, when it stands before the place and apart from other content. */
  const labelIn = (block, element, before) => {
    const names = new Set()
    for (const label of block.querySelectorAll('label')) if (!isSearch(label.control)) names.add(tidy(labelText(label)))
    for (const field of block.querySelectorAll(FIELDS)) if (isField(field) && !isSearch(field)) names.add(labelsOf(field).map(tidy).find((each) => each !== '') || '')
    names.delete('')
    if (names.size !== 1) return ''
    const [name] = names
    if ([nameOf(element), tidy(element.innerText)].includes(name)) return ''
    for (let at = before; at; at = at.previousElementSibling) {
      if (isSearch(at) || isSearch(at.control || null)) continue
      if (at.localName === 'label' || isField(at)) return name
      const label = at.querySelector('label')
      if (label) return label.control && at.contains(label.control) ? '' : name
    }
    return ''
  }
  const regionOf = (block) => {
    if (/^(html|body)$/.test(block.localName) || isField(block)) return ''
    const root = block.getRootNode()
    // As they are drawn: the words of two lines would be one word in \`textContent\`.
    const by = (block.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => id && root.getElementById(id)).filter((each) => each && !isField(each))
    const legend = block.localName === 'fieldset' ? [...block.children].find((each) => each.localName === 'legend') : null
    return tidy(by.map((each) => each.innerText).join(' ')) || tidy(block.getAttribute('aria-label')) || (legend ? tidy(legend.innerText) : '')
  }
  /** From the block that holds the place, and the last thing in it before the place, up to the page or its dialog. */
  const wayDown = (...from) => {
    const links = []
    // A form's field named \`children\` or \`getRootNode\` stands in place of the form's own property: a place is told without the rest then.
    try {
      walkUp(links, ...from)
    } catch {}
    return links
  }
  const walkUp = (links, block, before, level, element) => {
    const known = new Set()
    const add = (text) => {
      const plain = text.replace(/\\s/g, '').toLowerCase()
      if (plain === '' || known.has(plain) || links.length === ${MAX_LINKS}) return
      known.add(plain)
      links.unshift(text.slice(0, RAW))
    }
    let looked = 0
    let next = element
    for (let step = 1; block && links.length < ${MAX_LINKS}; step++) {
      if (element && step <= ${LABEL_STEPS} && links.length === 0 && !/^(main|nav|header|footer|aside|article|body|html|iframe)$/.test(block.localName)) add(labelIn(block, element, before))
      for (let at = before; at && level > 1 && ++looked <= ${MAX_BESIDE}; next = at, at = at.previousElementSibling) {
        const heading = headingOf(at, next)
        if (!heading || levelOf(heading) >= level || !heading.checkVisibility()) continue
        level = levelOf(heading)
        add(nameOf(heading) || '')
      }
      const region = regionOf(block)
      // A panel named by its tab, whose words are the heading taken already and a line about it.
      if (!links.some((each) => region.toLowerCase().startsWith(each.toLowerCase() + ' '))) add(region)
      if (block.localName === 'dialog' || /^(alert)?dialog$/.test(block.getAttribute('role') || '')) break
      if (block.localName === 'iframe') level = 7
      next = block
      before = block.previousElementSibling
      block = parentOf(block)
    }
  }
  /** Of several things: what holds for all of them. */
  const whereOf = (elements) => {
    const way = []
    for (let at = elements[0]; at; at = parentOf(at)) way.push(at)
    const steps = new Map(way.map((each, index) => [each, index]))
    let common = 0
    for (const element of elements) {
      let at = element
      while (at && !steps.has(at)) at = parentOf(at)
      common = Math.max(common, steps.get(at) || 0)
    }
    const heads = elements.flatMap((each) => [each.closest(HEADS), ...each.querySelectorAll(HEADS)]).filter((each) => each !== null)
    const level = heads.reduce((least, each) => Math.min(least, levelOf(each)), 7)
    const first = way[Math.max(common - 1, 0)]
    return wayDown(parentOf(first), first.previousElementSibling, level, common === 0 ? first : null)
  }
  /** Of an empty spot at this height of the block. */
  const whereAt = (block, y) => wayDown(block, [...block.children].findLast((each) => boxOf(each).y + boxOf(each).height <= y) || null, 7, null)`
