import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = join(import.meta.dirname, '..', 'src')
const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/
const files = (readdirSync(src, { recursive: true }) as string[])
  .filter((f) => /\.(css|tsx?)$/.test(f))
  .filter((f) => !f.endsWith('tokens.css') && !f.endsWith('tokens.test.ts'))

describe('design tokens', () => {
  it('src/styles/tokens.css is identical to design/design-system/tokens.css', () => {
    const a = readFileSync(join(src, 'styles', 'tokens.css'), 'utf8')
    const b = readFileSync(join(src, '..', 'design', 'design-system', 'tokens.css'), 'utf8')
    expect(a).toBe(b)
  })
  it('no raw colors outside tokens.css', () => {
    const bad = files.filter((f) => RAW_COLOR.test(readFileSync(join(src, f), 'utf8')))
    expect(bad.map((f) => relative(src, join(src, f)))).toEqual([])
  })
  it('base.css and main.tsx load tokens and the font', () => {
    const main = readFileSync(join(src, 'main.tsx'), 'utf8')
    expect(main).toContain('./styles/tokens.css')
    expect(main).toContain('@fontsource/be-vietnam-pro')
    expect(readFileSync(join(src, 'styles', 'base.css'), 'utf8')).toContain('var(--ux-page)')
  })
  it('the raw-color detector catches a violation', () => {
    expect(RAW_COLOR.test('color: #fff')).toBe(true)
    expect(RAW_COLOR.test('color: var(--ux-ink)')).toBe(false)
  })
})
