export const CURRENT_SCHEMA_VERSION = 1
export const MAX_BUNDLE_BYTES = 2_000_000
export const MAX_VERSIONS = 50
export const SECTIONS = ['pipeline', 'semantic', 'report', 'dashboard', 'i18n'] as const

export type Bundle = Record<string, unknown> & { schema_version: number }
export type BundleValidator = (bundle: Bundle) => string[]

/** Structural check. T0.6 replaces it with JSON Schema validation shared with the client. */
let validator: BundleValidator = (b) => {
  const errors: string[] = []
  for (const s of SECTIONS) {
    const v = b[s]
    if (v !== undefined && (typeof v !== 'object' || v === null || Array.isArray(v))) errors.push(`${s}: must be an object`)
  }
  return errors
}
export const setBundleValidator = (v: BundleValidator) => void (validator = v)

/** Rule 8: bundles carry schema_version and are migrated on load. Add one step per version bump. */
export function migrateBundle(input: unknown): { bundle: Bundle } | { errors: string[] } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { errors: ['bundle: must be an object'] }
  const raw = input as Record<string, unknown>
  const v = raw.schema_version
  if (!Number.isInteger(v) || (v as number) < 1) return { errors: ['schema_version: must be a positive integer'] }
  if ((v as number) > CURRENT_SCHEMA_VERSION)
    return { errors: [`schema_version ${String(v)} is newer than supported ${CURRENT_SCHEMA_VERSION}`] }
  const bundle = { ...raw } as Bundle // no older versions exist yet
  return { bundle }
}

export function validateBundle(input: unknown): { bundle: Bundle } | { errors: string[] } {
  const m = migrateBundle(input)
  if ('errors' in m) return m
  const errors = validator(m.bundle)
  return errors.length ? { errors } : m
}
