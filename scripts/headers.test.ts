import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const headers = readFileSync(join(import.meta.dirname, '..', 'public', '_headers'), 'utf8')
const csp = /Content-Security-Policy: (.*)/.exec(headers)?.[1] ?? ''

describe('public/_headers', () => {
  it('keeps connect-src self and allows only what DuckDB-WASM needs', () => {
    expect(csp).toContain("connect-src 'self'")
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(csp).not.toContain('unsafe-eval\'' + ' ')
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/)
    expect(csp).toContain("worker-src 'self' blob:")
    expect(csp).not.toMatch(/https?:\/\//)
  })
  it('/assets/* detaches the global no-store before adding immutable (Pages joins duplicate headers)', () => {
    const block = /^\/assets\/\*\n((?: {2}.*\n?)+)/m.exec(headers)?.[1] ?? ''
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    expect(lines.indexOf('! Cache-Control')).toBeGreaterThanOrEqual(0)
    expect(lines.indexOf('! Cache-Control')).toBeLessThan(lines.findIndex((l) => l.startsWith('Cache-Control:')))
  })
  it('makes /engine/* and /assets/* immutable', () => {
    for (const p of ['/engine/*', '/assets/*']) {
      const block = new RegExp(`^${p.replace('*', '\\*')}\\n((?:  .*\\n?)+)`, 'm').exec(headers)?.[1] ?? ''
      expect(block, p).toContain('Cache-Control: public, max-age=31536000, immutable')
    }
  })
})
