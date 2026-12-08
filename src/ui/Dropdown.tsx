import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

export interface Option {
  value: string
  label: string
}
interface Props {
  label: string
  value: string
  options: Option[]
  onChange: (v: string) => void
  size?: 'md' | 'sm'
  /** Shown when no option matches the value. */
  placeholder?: string
  disabled?: boolean
}

/** Custom listbox (no native select). Arrows move, Enter picks, Esc closes, typing jumps to a matching option. */
export function Dropdown({ label, value, options, onChange, size = 'md', placeholder = '', disabled }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const show = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const pick = (i: number) => {
    const o = options[i]
    if (o) onChange(o.value)
    setOpen(false)
  }
  const onKey = (e: KeyboardEvent) => {
    if (disabled) return
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show()
      setActive((a) => Math.min(options.length - 1, Math.max(0, a + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Home' || e.key === 'End') {
      if (open) {
        e.preventDefault()
        setActive(e.key === 'Home' ? 0 : options.length - 1)
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (open) pick(active)
      else show()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const now = Date.now()
      typed.current = { text: (now - typed.current.at < 800 ? typed.current.text : '') + e.key.toLowerCase(), at: now }
      const hit = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text))
      if (hit >= 0) {
        if (!open) show()
        setActive(hit)
      }
    }
  }
  const listId = `${id}-list`
  return (
    <div className="field" ref={root}>
      <span className="lbl" id={`${id}-label`}>
        {label}
      </span>
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
        disabled={disabled}
        className={`control${size === 'sm' ? ' sm' : ''}${open ? ' open' : ''}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        <span className="v" id={`${id}-value`}>
          {current?.label ?? placeholder}
        </span>
        <svg className="chev" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open ? (
        <div className="pop" role="listbox" id={listId} aria-labelledby={`${id}-label`}>
          {options.map((o, i) => (
            <div
              key={o.value}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={`opt${i === active ? ' on' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
              onMouseEnter={() => setActive(i)}
            >
              {o.label}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
