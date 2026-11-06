// @vitest-environment node
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../', import.meta.url))
const eslint = new ESLint({ cwd: root })

it.each(['src/probe.tsx', 'src/nested/deep/probe.tsx', 'src/.probe.tsx'])(
  'keeps TypeScript and accessibility rules active for %s',
  async (filePath) => {
    const [result] = await eslint.lintText(
      'export function Probe() { return <img src="local.png" /> }',
      { filePath: path.join(root, filePath) },
    )
    expect(result.fatalErrorCount).toBe(0)
    expect(
      result.messages.some((message) => message.ruleId?.endsWith('/alt-text')),
    ).toBe(true)
  },
)

it('still ignores nested build output', async () => {
  expect(
    await eslint.isPathIgnored(path.join(root, 'dist/nested/probe.tsx')),
  ).toBe(true)
})

it.each([
  'eslint',
  '@eslint/config-array',
  '@typescript-eslint/typescript-estree',
  'eslint-plugin-jsx-a11y-x',
])(
  'keeps the minimatch API used by %s working on POSIX and Windows paths',
  (consumer) => {
    const require = createRequire(import.meta.url)
    const dependency = createRequire(require.resolve(consumer))('minimatch')
    expect(
      new dependency.Minimatch('**/*.{ts,tsx}', { dot: true }).match(
        'src/.hidden/probe.tsx',
      ),
    ).toBe(true)
    expect(
      new dependency.Minimatch('src\\**\\*.tsx', {
        windowsPathsNoEscape: true,
      }).match('src/nested/probe.tsx'),
    ).toBe(true)
    expect(dependency.minimatch('CustomLabel', 'Custom*')).toBe(true)
    expect(dependency.minimatch('src/probe.js', '**/*.{ts,tsx}')).toBe(false)
  },
)
