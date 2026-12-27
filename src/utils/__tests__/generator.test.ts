import { describe, it, expect } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { generateStory } from '../generator.js'
import { analyzeComponent } from '../scanner.js'
import type { StorybookMCPConfig, ComponentAnalysis } from '../../types.js'

function makeConfig(overrides: Partial<StorybookMCPConfig> = {}): StorybookMCPConfig {
  return {
    rootDir: '/tmp/test-project',
    libraries: [{ name: 'ui', path: 'src/components', storyTitlePrefix: 'Components' }],
    framework: 'vanilla',
    storyFilePattern: '**/*.stories.{ts,tsx}',
    componentPatterns: ['**/src/**/*.tsx'],
    excludePatterns: ['**/node_modules/**'],
    ...overrides,
  }
}

function makeAnalysis(overrides: Partial<ComponentAnalysis> = {}): ComponentAnalysis {
  return {
    name: 'Button',
    filePath: 'src/components/Button.tsx',
    library: 'ui',
    hasStory: false,
    exportType: 'named',
    props: [],
    dependencies: {
      usesRouter: false, usesReactQuery: false, usesChakra: false,
      usesShadcn: false, usesTamagui: false, usesGluestack: false,
      usesReactNative: false, usesEmotion: false, usesTailwind: false,
      usesFramerMotion: false, usesMSW: false, usesGlobalState: false,
      otherImports: [],
    },
    suggestions: [],
    sourcePreview: '',
    ...overrides,
  }
}

describe('generator', () => {
  it('generates story with SB10 imports', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis(), { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toContain("import type { Meta, StoryObj } from '@storybook/react'")
  })

  it('generates story with tags: []', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis(), { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toContain('tags: []')
    expect(story.content).not.toContain("'autodocs'")
  })

  it('generates Default story export', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis(), { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toContain('export const Default: Story')
    expect(story.stories).toContain('Default')
  })

  it('forwards Storybook args to each rendered size and variant', async () => {
    const analysis = makeAnalysis({
      props: [
        { name: 'variant', type: "'solid' | 'outline'", required: false, controlType: 'select', controlOptions: ['solid', 'outline'] },
        { name: 'size', type: "'sm' | 'md' | 'lg'", required: false, controlType: 'select', controlOptions: ['sm', 'md', 'lg'] },
      ],
    })
    const story = await generateStory(makeConfig(), analysis, { componentPath: 'src/components/Button.tsx', includeVariants: true })
    
    // Should have variant stories
    expect(story.content).toContain('export const Sizes: Story')
    expect(story.content).toContain('export const Variants: Story')
    
    expect(story.content).toMatch(/export const Sizes: Story = \{\s*render: \(args\)/)
    expect(story.content).toMatch(/export const Variants: Story = \{\s*render: \(args\)/)
    expect(story.content).toContain('<Button {...args} size={"sm"} />')
    expect(story.content).toContain('<Button {...args} variant={"solid"} />')
  })

  it('generates interactive story for web components', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis(), {
      componentPath: 'src/components/Button.tsx',
      includeInteractive: true,
    })
    expect(story.stories).toEqual(['Default', 'RendersCorrectly'])
    expect(story.content).toContain('expect(canvasElement.firstElementChild).toBeInTheDocument()')
    expect(story.content).toContain("import { expect } from 'storybook/test'")
  })

  it('renders each color palette with inherited args alongside style variants', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis({
      props: [
        { name: 'label', type: 'string', required: true },
        { name: 'variant', type: "'solid' | 'outline'", required: false, controlOptions: ['solid', 'outline'] },
        { name: 'colorPalette', type: "'red' | 'blue'", required: false, controlOptions: ['red', 'blue'] },
      ],
    }), { componentPath: 'src/components/Button.tsx', includeVariants: true })

    expect(story.stories).toEqual(['Default', 'Variants', 'ColorPalettes'])
    expect(story.content).toContain('<Button {...args} colorPalette={"red"} />')
    expect(story.content).toContain('<Button {...args} colorPalette={"blue"} />')
  })

  it.each([
    { tag: 'button', handler: 'onClick', hasPlays: true },
    { tag: 'div', handler: 'onClick', hasPlays: false },
    { tag: 'button', handler: 'onClose', hasPlays: false },
  ])('generates only supported activation plays for <$tag> and $handler', async ({ tag, handler, hasPlays }) => {
    const rootDir = await mkdtemp(path.join(tmpdir(), 'story-activation-'))
    const config = makeConfig({ rootDir })
    const componentPath = 'Button.tsx'

    try {
      await writeFile(path.join(rootDir, componentPath), `
interface ButtonProps {
  label: string
  ${handler}${hasPlays ? '' : '?'}: () => void
}

export const Button = ({ label, ${handler} }: ButtonProps) => (
  <${tag} onClick={${handler}}>{label}</${tag}>
)
`)
      const analysis = await analyzeComponent(config, componentPath)
      const story = await generateStory(config, analysis, { componentPath, includeInteractive: true })

      expect(story.stories).toEqual(hasPlays
        ? ['Default', 'RendersCorrectly', 'ClickInteraction', 'KeyboardNavigation']
        : ['Default', 'RendersCorrectly'])

      if (hasPlays) {
        const [metaAndRender, click, keyboard] = story.content.split(/export const (?:ClickInteraction|KeyboardNavigation):/)
        expect(metaAndRender).toContain('onClick: fn()')
        expect(click).toContain('onClick: fn()')
        expect(click).toContain('await userEvent.click(button)')
        expect(click).toContain('expect(args.onClick).toHaveBeenCalledTimes(1)')
        expect(keyboard).toContain('onClick: fn()')
        expect(keyboard).toContain('await userEvent.tab()')
        expect(keyboard).toContain('expect(button).toHaveFocus()')
        expect(keyboard).toContain("await userEvent.keyboard('{Enter}')")
        expect(keyboard).toContain('expect(args.onClick).toHaveBeenCalledTimes(1)')
      } else {
        expect(story.content).not.toContain('fn()')
        expect(story.content).not.toContain('userEvent')
      }
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('skips interactive story for react-native', async () => {
    const analysis = makeAnalysis({
      dependencies: {
        usesRouter: false, usesReactQuery: false, usesChakra: false,
        usesShadcn: false, usesTamagui: false, usesGluestack: false,
        usesReactNative: true, usesEmotion: false, usesTailwind: false,
        usesFramerMotion: false, usesMSW: false, usesGlobalState: false,
        otherImports: [],
      },
    })
    const story = await generateStory(makeConfig(), analysis, {
      componentPath: 'src/components/Button.tsx',
      includeInteractive: true,
    })
    expect(story.stories).toEqual(['Default'])
    expect(story.content).not.toContain('storybook/test')
  })

  it('adds router decorator when component uses router', async () => {
    const analysis = makeAnalysis({
      dependencies: {
        usesRouter: true, usesReactQuery: false, usesChakra: false,
        usesShadcn: false, usesTamagui: false, usesGluestack: false,
        usesReactNative: false, usesEmotion: false, usesTailwind: false,
        usesFramerMotion: false, usesMSW: false,
        usesGlobalState: false, otherImports: [],
      },
    })
    const story = await generateStory(makeConfig(), analysis, { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toContain('withRouter')
    expect(story.content).toContain('decorators:')
  })

  it('handles component with no props', async () => {
    const story = await generateStory(makeConfig(), makeAnalysis({ props: [] }), { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toContain('export const Default: Story')
    expect(story.filePath).toContain('.stories.tsx')
  })

  it('handles component with event handlers', async () => {
    const analysis = makeAnalysis({
      props: [
        { name: 'onClick', type: '() => void', required: false },
        { name: 'children', type: 'string', required: false },
      ],
    })
    const story = await generateStory(makeConfig(), analysis, { componentPath: 'src/components/Button.tsx' })
    expect(story.content).toBeTruthy()
  })
})

describe('generator - Next.js', () => {
  it('imports Meta/StoryObj from @storybook/nextjs when isNextjs is true', async () => {
    const config = makeConfig({ isNextjs: true })
    const story = await generateStory(config, makeAnalysis(), {
      componentPath: 'src/components/Button.tsx'
    })
    expect(story.content).toContain(
      "import type { Meta, StoryObj } from '@storybook/nextjs'"
    )
    expect(story.content).not.toContain(
      "import type { Meta, StoryObj } from '@storybook/react'"
    )
  })

  it("imports from @storybook/nextjs when framework is 'nextjs' (vanilla Next.js)", async () => {
    const config = makeConfig({ framework: 'nextjs' })
    const story = await generateStory(config, makeAnalysis(), {
      componentPath: 'src/components/Button.tsx'
    })
    expect(story.content).toContain(
      "import type { Meta, StoryObj } from '@storybook/nextjs'"
    )
  })

  it('does NOT add withRouter decorator for Next.js + router-using component', async () => {
    const config = makeConfig({ isNextjs: true })
    const analysis = makeAnalysis({
      dependencies: {
        usesRouter: true,
        usesReactQuery: false,
        usesChakra: false,
        usesShadcn: false,
        usesTamagui: false,
        usesGluestack: false,
        usesReactNative: false,
        usesEmotion: false,
        usesTailwind: false,
        usesFramerMotion: false,
        usesMSW: false,
        usesGlobalState: false,
        otherImports: []
      }
    })
    const story = await generateStory(config, analysis, {
      componentPath: 'src/components/Button.tsx'
    })
    expect(story.content).not.toContain('withRouter')
    expect(story.content).not.toContain('storybook-addon-remix-react-router')
  })

  it('still adds withRouter decorator for non-Next.js + router-using component', async () => {
    const analysis = makeAnalysis({
      dependencies: {
        usesRouter: true,
        usesReactQuery: false,
        usesChakra: false,
        usesShadcn: false,
        usesTamagui: false,
        usesGluestack: false,
        usesReactNative: false,
        usesEmotion: false,
        usesTailwind: false,
        usesFramerMotion: false,
        usesMSW: false,
        usesGlobalState: false,
        otherImports: []
      }
    })
    const story = await generateStory(makeConfig(), analysis, {
      componentPath: 'src/components/Button.tsx'
    })
    expect(story.content).toContain('withRouter')
  })
})
