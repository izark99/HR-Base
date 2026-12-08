import { describe, expect, it } from 'vitest'
import { engineBundle } from './engine-urls'

describe('engineBundle', () => {
  it('points at same-origin /engine/<version>/ files only', () => {
    const b = engineBundle()
    expect(b.mainModule).toBe('/engine/1.32.0/duckdb-eh.wasm')
    expect(b.mainWorker).toBe('/engine/1.32.0/duckdb-browser-eh.worker.js')
  })
})
