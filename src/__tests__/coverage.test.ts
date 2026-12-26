import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getComponentCoverage, listComponents } from '../tools.js'
import { DEFAULT_CONFIG, type StorybookMCPConfig } from '../types.js'
import { DEFAULT_COMPONENT_PATTERNS } from '../utils/constants.js'

let rootDir: string

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'storybook-mcp-coverage-'))
})

afterEach(() => {
  fs.rmSync(rootDir, { recursive: true, force: true })
})

function write(relativePath: string, content: string) {
  const filePath = path.join(rootDir, relativePath)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

function config(): StorybookMCPConfig {
  return {
    ...DEFAULT_CONFIG,
    rootDir,
    framework: 'vanilla',
    componentPatterns: DEFAULT_COMPONENT_PATTERNS,
    libraries: [
      { name: 'ui', path: 'ui', storyTitlePrefix: 'UI' },
      { name: 'shared', path: 'shared', storyTitlePrefix: 'Shared' }
    ]
  }
}

describe('component story coverage', () => {
  it('counts only React component exports from the selected library', async () => {
    write('ui/Button.tsx', 'export default () => <button />')
    write('stories/Button.stories.ts', 'export default {}')
    write('ui/Badge.tsx', 'import { memo } from "react"; const Badge = memo(() => <span />); export { Badge }')
    write('ui/Legacy.tsx', 'import React from "react"; export class Legacy extends React.PureComponent { render() { return null } }')
    write('ui/Input.tsx', 'import { forwardRef, createElement as element } from "react"; export const Input = forwardRef((props, ref) => element("input", { ...props, ref }))')
    write('ui/Helper.tsx', 'const Local = () => <div />; export const Helper = () => "return <span />"')
    write('ui/Helper.stories.tsx', 'export default {}')
    write('ui/Factory.tsx', 'export const Factory = () => () => <article />')
    write('ui/Empty.tsx', '')
    write('ui/utils.tsx', 'export const noop = () => {}')
    write('ui/Badge.test.tsx', 'export const Fixture = () => <span />')
    write('shared/Card.tsx', 'export const Card = () => <article />')

    expect(await getComponentCoverage(config(), { library: 'ui' })).toEqual({
      covered: 1,
      total: 4,
      percentage: 25,
      grade: 'D',
      withStories: 1,
      withoutStories: 3,
      notAnalyzable: 3
    })
    const missing = await listComponents(config(), { library: 'ui', hasStory: false })
    expect(missing.components.map(component => component.name)).toEqual(['Badge', 'Input', 'Legacy'])
  })

  it.each([
    { covered: 0, total: 0, percentage: 0, grade: 'F' },
    { covered: 1, total: 5, percentage: 20, grade: 'F' },
    { covered: 1, total: 4, percentage: 25, grade: 'D' },
    { covered: 2, total: 4, percentage: 50, grade: 'C' },
    { covered: 3, total: 4, percentage: 75, grade: 'B' },
    { covered: 26, total: 29, percentage: 90, grade: 'A' }
  ])('scores $covered of $total as $percentage% ($grade)', async expected => {
    for (let index = 0; index < expected.total; index++) {
      const name = `Component${index}`
      write(`ui/${name}.tsx`, `export const ${name} = () => <div />`)
      if (index < expected.covered) write(`ui/${name}.stories.tsx`, 'export default {}')
    }

    expect(await getComponentCoverage(config())).toMatchObject(expected)
  })
})
