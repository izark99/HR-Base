export interface SchemaError {
  instancePath: string
  schemaPath: string
  keyword: string
  message?: string
  params: Record<string, unknown>
}
export interface Validator {
  (data: unknown): boolean
  errors?: SchemaError[] | null
}
export const bundle: Validator
export const pipeline: Validator
export const semantic: Validator
export const report: Validator
export const dashboard: Validator
export const i18n: Validator
