import { describe, expect, it } from 'vitest'
import { engineVersion, resolveEngineFile } from './engine-dev'

describe('local engine fallback (node_modules)', () => {
  const v = engineVersion()
  it('reads the pinned duckdb-wasm version', () => {
    expect(v).toBe('1.32.0')
  })
  it('resolves the two allowed files from node_modules', () => {
    for (const f of ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) {
      const r = resolveEngineFile(`/engine/${v}/${f}`)
      expect(r?.path.endsWith(f)).toBe(true)
      expect(r?.contentType).toBe(f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
    }
  })
  it('refuses other files, other versions and traversal', () => {
    for (const p of [`/engine/${v}/package.json`, '/engine/0.0.1/duckdb-eh.wasm', `/engine/${v}/../duckdb-eh.wasm`, '/engine/duckdb-eh.wasm', '/other']) {
      expect(resolveEngineFile(p), p).toBeNull()
    }
  })
})
