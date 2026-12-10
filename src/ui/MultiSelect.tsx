import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../i18n/context'

interface Props {
  label: string
  options: readonly string[]
  /** Selected values; empty means no filter. */
  value: string[]
  onChange: (v: string[]) => void
  disabled?: boolean
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').toLowerCase()

/**
 * Custom multi-select with a search field. Nothing selected and everything selected both read "All": a filter that
 * keeps every value is no filter. Arrows move, Enter toggles, Esc closes; the popup stays open while picking.
 */
export function MultiSelect({ label, options, value, onChange, disabled }: Props) {
  const { t } = useI18n()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)

  const shown = useMemo(() => options.filter((o) => fold(o).includes(fold(query.trim()))), [options, query])
  useEffect(() => {
    if (!open) return
    search.current?.focus()
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const chosen = new Set(value)
  const everything = options.length > 0 && options.every((o) => chosen.has(o))
  const text = value.length === 0 || everything ? t('multi.all') : value.length === 1 ? (value[0] ?? '') : `${value.length} ${t('multi.selected')}`
  const toggle = (o: string) => onChange(chosen.has(o) ? value.filter((v) => v !== o) : [...value, o])
  const close = () => {
    setOpen(false)
    setQuery('')
    trigger.current?.focus()
  }
  const show = () => {
    setActive(0)
    setOpen(true)
  }
  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) show()
    }
  }
  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.min(shown.length - 1, Math.max(0, a + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const o = shown[active]
      if (o !== undefined) toggle(o)
    }
  }
  // Select all and Clear act on what the search shows, so "select every sector containing X" works
  const selectShown = () => onChange([...value, ...shown.filter((o) => !chosen.has(o))])
  const clearShown = () => onChange(value.filter((v) => !shown.includes(v)))
  const listId = `${id}-list`
  return (
    <div className="field" ref={root}>
      <span className="lbl" id={`${id}-label`}>{label}</span>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${id}-label ${id}-value`}
        disabled={disabled}
        className={`control${open ? ' open' : ''}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onTriggerKey}
      >
        <span className="v" id={`${id}-value`}>{text}</span>
        <svg className="chev" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open ? (
        <div className="pop multi" onKeyDown={onSearchKey}>
          <div className="search">
            <input ref={search} type="text" className="textin" aria-label={t('multi.search')} placeholder={t('multi.search')} value={query} onChange={(e) => { setQuery(e.target.value); setActive(0) }} aria-controls={listId} aria-activedescendant={shown[active] === undefined ? undefined : `${id}-opt-${active}`} />
            {query !== '' ? (
              <button type="button" className="clear" aria-label={t('multi.clearSearch')} onClick={() => { setQuery(''); search.current?.focus() }}>×</button>
            ) : null}
          </div>
          <div className="acts">
            <button type="button" onClick={selectShown} disabled={shown.length === 0}>{t('multi.selectAll')}</button>
            <button type="button" onClick={clearShown} disabled={shown.length === 0}>{t('multi.clear')}</button>
          </div>
          <div className="sep" />
          <div role="listbox" id={listId} aria-labelledby={`${id}-label`} aria-multiselectable="true" className="opts">
            {shown.map((o, i) => (
              <div
                key={o}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={chosen.has(o)}
                className={`opt${i === active ? ' on' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(o)}
                onMouseEnter={() => setActive(i)}
              >
                <span data-testid="mark" className={chosen.has(o) ? 'cb on' : 'cb'} aria-hidden="true" />
                <span>{o}</span>
              </div>
            ))}
            {shown.length === 0 ? <div className="caption muted none">{t('multi.none')}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
