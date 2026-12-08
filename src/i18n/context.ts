import { createContext, useContext } from 'react'
import type { Label } from '../config/types'
import type { Lang } from './i18n'
import type { MoneyUnit } from './money'

export interface I18nValue {
  lang: Lang
  setLang: (l: Lang) => void
  unit: MoneyUnit
  setUnit: (u: MoneyUnit) => void
  t: (key: string) => string
  label: (l: Label) => string
  /** Money amount in dong, shown in the chosen unit. */
  money: (value: number | null | undefined) => string
}

export const I18nContext = createContext<I18nValue | null>(null)

export function useI18n(): I18nValue {
  const v = useContext(I18nContext)
  if (!v) throw new Error('useI18n must be used inside I18nProvider')
  return v
}
