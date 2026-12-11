import { describe, expect, it } from 'vitest'
import { replyParts, replyPrompt } from '../sessions/ask.js'
import { mentionPictures, pictureContent } from './pictures.js'

const INBOX = 'C:/w/.temp/inbox'
const prompt = replyPrompt(
  { from: 'page', answers: {}, text: 'What is on these?', files: [`${INBOX}/my shot.PNG`, `${INBOX}/b.jpeg`, `${INBOX}/log.txt`, `${INBOX}/gone.png`] },
  null,
  'en',
)
const present = (...paths: string[]) => (path: string) => paths.includes(path)

// BTN-2102: the CLI attaches a picture named by `@"path"` in a message that starts a turn, so the model needs no Read call.
describe('mentionPictures', () => {
  it('names each picture that is there by @ in quotes, other files by their path', () => {
    const mentioned = mentionPictures(prompt, present(`${INBOX}/my shot.PNG`, `${INBOX}/b.jpeg`, `${INBOX}/log.txt`))
    expect(mentioned).toContain(`- @"${INBOX}/my shot.PNG"\n- @"${INBOX}/b.jpeg"\n- ${INBOX}/log.txt\n- ${INBOX}/gone.png`)
    expect(replyParts(mentioned, null)).toEqual(replyParts(prompt, null))
  })

  it('leaves a path with a quote, which the mention cannot hold, and a prompt without files', () => {
    const quoted = replyPrompt({ from: 'page', answers: {}, text: '', files: [`${INBOX}/a"b.png`] }, null, 'en')
    expect(mentionPictures(quoted, () => true)).toBe(quoted)
    expect(mentionPictures('ABC-1', () => true)).toBe('ABC-1')
  })
})

// BTN-2102: mid-turn the CLI pastes a steered message into a tool result, where `@` attaches nothing; an image block does.
describe('pictureContent', () => {
  it('puts each picture that reads as an image block before the text', () => {
    const content = pictureContent(prompt, (path) => (path.endsWith('gone.png') ? undefined : Buffer.from(path)))
    expect(content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from(`${INBOX}/my shot.PNG`).toString('base64') } },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(`${INBOX}/b.jpeg`).toString('base64') } },
      { type: 'text', text: prompt },
    ])
  })

  it('keeps the text alone when no picture reads', () => {
    expect(pictureContent(prompt, () => undefined)).toBe(prompt)
    expect(pictureContent('ABC-1', () => Buffer.from('x'))).toBe('ABC-1')
  })
})
