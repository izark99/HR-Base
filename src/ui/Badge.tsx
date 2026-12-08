import type { ReactNode } from 'react'

/** Status is always a word, never colour alone. */
export function Badge({ tone, children }: { tone: 'pass' | 'warn' | 'fail' | 'info' | 'accent'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>
}
