import type { Label } from '../config/types'
import { MESSAGES } from './messages'

export type Lang = 'vi' | 'en'
export const LANGS: readonly Lang[] = ['vi', 'en']
export const DEFAULT_LANG: Lang = 'vi'

/** Pick the label for a language; an empty text falls back to the other language. */
export function resolveLabel(label: Label, lang: Lang): string {
  const other: Lang = lang === 'vi' ? 'en' : 'vi'
  return label[lang] || label[other]
}

/** Override from config, then built-in message, then the key itself. */
export function translate(key: string, lang: Lang, overrides?: Record<string, Label>): string {
  const o = overrides?.[key]
  if (o) return resolveLabel(o, lang)
  const m = (MESSAGES as Record<string, Label>)[key]
  return m ? resolveLabel(m, lang) : key
}
