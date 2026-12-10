import { useEffect, useRef, type ReactNode } from 'react'

/** Modal dialog: focus moves in, Tab stays inside, Esc closes. Never the browser-native confirm. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = box.current?.querySelector<HTMLElement>('input, textarea, button')
    first?.focus()
    return () => previous?.focus()
  }, [])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && box.current) {
      const items = [...box.current.querySelectorAll<HTMLElement>('input, textarea, button:not([disabled])')]
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last?.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first?.focus()
      }
    }
  }
  return (
    <div className="dialog-overlay" onKeyDown={onKey}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <h2 className="h3">{title}</h2>
        {children}
      </div>
    </div>
  )
}
