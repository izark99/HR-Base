import { describe, expect, it } from 'vitest'
import { toBundle } from '../../server/bundle'
import { validateConfigBundle } from '../validate'
import { DEFAULT_DASHBOARD } from './dashboard'
import { DEFAULT_PIPELINE, DEFAULT_LOOKUP_IDS } from './pipeline'
import { DEFAULT_REPORT } from './report'
import { DEFAULT_SEMANTIC, SEMANTIC_LOOKUP_IDS } from './semantic'

describe('default presets as one bundle', () => {
  const bundle = toBundle({ pipeline: DEFAULT_PIPELINE, semantic: DEFAULT_SEMANTIC, report: DEFAULT_REPORT, dashboard: DEFAULT_DASHBOARD, i18n: {} })

  it('is accepted by the same validation the server runs on every draft save (a first save must not be refused)', () => {
    expect(validateConfigBundle(bundle)).toEqual([])
  })

  it('declares every lookup table the app lets the admin import', () => {
    const ids = (DEFAULT_SEMANTIC.lookups ?? []).map((l) => l.id)
    for (const id of [...DEFAULT_LOOKUP_IDS, ...SEMANTIC_LOOKUP_IDS]) expect(ids).toContain(id)
    // each declares columns, so an empty table can still be checked
    for (const l of DEFAULT_SEMANTIC.lookups ?? []) expect(l.columns?.length ?? 0).toBeGreaterThan(0)
  })
})
