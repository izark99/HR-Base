import type { ReactNode } from 'react'

/** Custom checkbox (no native input): role="checkbox", Space and Enter toggle. */
export function Checkbox({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} disabled={disabled} className="check" onClick={() => onChange(!checked)}>
      <span className={checked ? 'cb on' : 'cb'} aria-hidden="true" />
      <span>{children}</span>
    </button>
  )
}
