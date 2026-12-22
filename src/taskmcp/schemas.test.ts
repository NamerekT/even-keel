import { describe, expect, it } from 'vitest'
import { BROWSER_TOOLS } from '../browser/server.js'
import { LOGBOOK_TOOLS } from '../logbook/server.js'
import { MEMORY_TOOLS } from '../memory/mcp.js'
import { toolSpecs, type ToolSpec } from './tools.js'

/** The paths of every schema node whose `type` is a list holding `array` or `object`. */
function nullableContainers(schema: unknown, path: string): string[] {
  if (typeof schema !== 'object' || schema === null) return []
  if (Array.isArray(schema)) return schema.flatMap((each, index) => nullableContainers(each, `${path}[${index}]`))
  const node = schema as Record<string, unknown>
  const own = Array.isArray(node.type) && node.type.some((each) => each === 'array' || each === 'object') ? [path] : []
  return [...own, ...Object.entries(node).flatMap(([key, value]) => nullableContainers(value, `${path}.${key}`))]
}

const variants: ToolSpec[] = [false, true].flatMap((withProject) => [false, true].flatMap((withTask) => toolSpecs(withProject, { components: true, attachments: true }, withTask)))

describe('input schemas every model provider takes (EKR-162)', () => {
  // Gemini through the Copilot API answers 400 "invalid request body" to a `type` list with `array` or `object`.
  it.each([
    ['tasks', variants],
    ['memory', MEMORY_TOOLS],
    ['logbook', LOGBOOK_TOOLS],
    ['browser', BROWSER_TOOLS],
  ])('the %s server has no type list with array or object', (_server, tools) => {
    expect(tools.flatMap((tool) => nullableContainers(tool.inputSchema, tool.name))).toEqual([])
  })
})
