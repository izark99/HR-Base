import { useId } from 'react'

interface Common {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string | undefined
  placeholder?: string
  disabled?: boolean
  /** Password field: masked, and the browser may offer to fill it. */
  secret?: 'current' | 'new'
  autoFocus?: boolean
}

/** Label above, error text below. Single line. */
export function TextField({ label, value, onChange, error, placeholder, disabled, mono, secret, autoFocus }: Common & { mono?: boolean }) {
  const id = useId()
  return (
    <div className="field">
      <label className="lbl" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={secret ? 'password' : 'text'}
        autoComplete={secret ? (secret === 'new' ? 'new-password' : 'current-password') : undefined}
        autoFocus={autoFocus}
        className={`control textin${error ? ' err' : ''}${mono ? ' mono' : ''}`}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? <span className="caption err-text">{error}</span> : null}
    </div>
  )
}

/** Multi-line text, used for SQL (mono) and for lists with one item per line. */
export function AreaField({ label, value, onChange, error, placeholder, disabled, mono, rows = 3 }: Common & { mono?: boolean; rows?: number }) {
  const id = useId()
  return (
    <div className="field">
      <label className="lbl" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        className={`control area${error ? ' err' : ''}${mono ? ' mono' : ''}`}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
      {error ? <span className="caption err-text">{error}</span> : null}
    </div>
  )
}
