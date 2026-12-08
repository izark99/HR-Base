import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { resolveLabel, translate } from './i18n'
import { useI18n } from './context'
import { I18nProvider } from './I18nProvider'

describe('resolveLabel / translate', () => {
  it('picks the language and falls back to the other one', () => {
    expect(resolveLabel({ vi: 'Nhân sự', en: 'People' }, 'vi')).toBe('Nhân sự')
    expect(resolveLabel({ vi: 'Nhân sự', en: 'People' }, 'en')).toBe('People')
    expect(resolveLabel({ vi: '', en: 'People' }, 'vi')).toBe('People')
  })
  it('translates built-in keys, with config overrides winning and the key as last resort', () => {
    expect(translate('app.title', 'vi')).toBe('HR-Base')
    expect(translate('lang.switch', 'en')).toBe('Language')
    expect(translate('lang.switch', 'vi')).toBe('Ngôn ngữ')
    expect(translate('lang.switch', 'en', { 'lang.switch': { vi: 'Ngôn ngữ X', en: 'Lang X' } })).toBe('Lang X')
    expect(translate('does.not.exist', 'vi')).toBe('does.not.exist')
  })
  it('has both languages for every built-in key', async () => {
    const { MESSAGES } = await import('./messages')
    for (const [k, v] of Object.entries(MESSAGES)) {
      expect(v.vi, k).not.toBe('')
      expect(v.en, k).not.toBe('')
    }
  })
})

function Probe() {
  const { lang, setLang, t, unit, setUnit, money } = useI18n()
  return (
    <div>
      <span data-testid="lang">{lang}</span>
      <span data-testid="title">{t('lang.switch')}</span>
      <span data-testid="unit">{unit}</span>
      <span data-testid="money">{money(2_500_000_000)}</span>
      <button onClick={() => setLang('en')}>en</button>
      <button onClick={() => setUnit('billion')}>bn</button>
    </div>
  )
}

describe('I18nProvider', () => {
  beforeEach(() => localStorage.clear())
  it('defaults to Vietnamese and dong-derived million display', () => {
    render(<I18nProvider><Probe /></I18nProvider>)
    expect(screen.getByTestId('lang').textContent).toBe('vi')
    expect(screen.getByTestId('title').textContent).toBe('Ngôn ngữ')
    expect(screen.getByTestId('unit').textContent).toBe('million')
    expect(screen.getByTestId('money').textContent).toBe('2.500,0')
  })
  it('switches language and unit, and remembers them', () => {
    const { unmount } = render(<I18nProvider><Probe /></I18nProvider>)
    act(() => screen.getByText('en').click())
    act(() => screen.getByText('bn').click())
    expect(screen.getByTestId('title').textContent).toBe('Language')
    expect(screen.getByTestId('money').textContent).toBe('2.50')
    unmount()
    render(<I18nProvider><Probe /></I18nProvider>)
    expect(screen.getByTestId('lang').textContent).toBe('en')
    expect(screen.getByTestId('unit').textContent).toBe('billion')
  })
  it('sets the html lang attribute', () => {
    render(<I18nProvider><Probe /></I18nProvider>)
    expect(document.documentElement.lang).toBe('vi')
    act(() => screen.getByText('en').click())
    expect(document.documentElement.lang).toBe('en')
  })
})
