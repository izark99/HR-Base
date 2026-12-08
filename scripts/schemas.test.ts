import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')

describe('compiled schema validators', () => {
  it('validators.gen.js is up to date with public/schema (run npm run schemas)', () => {
    expect(() => execFileSync('node', ['scripts/build-schemas.mjs', '--check'], { cwd: root, stdio: 'pipe' })).not.toThrow()
  })
  it('contains no runtime code generation or CommonJS require (Workers and CSP forbid eval)', () => {
    const code = readFileSync(join(root, 'src', 'config', 'validators.gen.js'), 'utf8')
    expect(code).not.toMatch(/new Function|\beval\(|require\(/)
  })
})
