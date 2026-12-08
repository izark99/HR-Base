import { CURRENT_SCHEMA_VERSION, validateConfigBundle } from '../../src/config/validate'

export { CURRENT_SCHEMA_VERSION }
/** SPEC: config bundle under 900 KB. Measured in UTF-8 bytes, which is what D1 stores. */
export const MAX_BUNDLE_BYTES = 900_000
export const MAX_VERSIONS = 50
export const SECTIONS = ['pipeline', 'semantic', 'report', 'dashboard', 'i18n'] as const

export type Bundle = Record<string, unknown> & { schema_version: number }
export type BundleValidator = (bundle: Bundle) => string[]

let validator: BundleValidator = (b) => validateConfigBundle(b)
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
