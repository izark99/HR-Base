import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Label } from '../config/types'
import { I18nContext, type I18nValue } from './context'
import { DEFAULT_LANG, LANGS, resolveLabel, translate, type Lang } from './i18n'
import { formatMoney, MONEY_UNITS, type MoneyUnit } from './money'

const LANG_KEY = 'hrbase.lang'
const UNIT_KEY = 'hrbase.unit'
const DEFAULT_UNIT: MoneyUnit = 'million'

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return (allowed as readonly string[]).includes(v ?? '') ? (v as T) : fallback
  } catch {
    return fallback
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: keep the choice for this session only */
  }
}

export function I18nProvider({ children, overrides }: { children: ReactNode; overrides?: Record<string, Label> }) {
  const [lang, setLangState] = useState<Lang>(() => read('hrbase.lang', LANGS, DEFAULT_LANG))
  const [unit, setUnitState] = useState<MoneyUnit>(() => read('hrbase.unit', MONEY_UNITS, DEFAULT_UNIT))

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    write(LANG_KEY, l)
  }, [])
  const setUnit = useCallback((u: MoneyUnit) => {
    setUnitState(u)
    write(UNIT_KEY, u)
  }, [])

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      unit,
      setUnit,
      t: (key) => translate(key, lang, overrides),
      label: (l) => resolveLabel(l, lang),
      money: (v) => formatMoney(v, unit, lang),
    }),
    [lang, unit, overrides, setLang, setUnit],
  )
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
