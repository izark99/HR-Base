import type { ReactNode } from 'react'

export function Banner({ tone = 'warn', children }: { tone?: 'ok' | 'warn' | 'err'; children: ReactNode }) {
  return (
    <div className={`banner${tone === 'ok' ? ' ok' : tone === 'err' ? ' err' : ''}`} role={tone === 'err' ? 'alert' : 'status'}>
      <div className="grow">{children}</div>
    </div>
  )
}
