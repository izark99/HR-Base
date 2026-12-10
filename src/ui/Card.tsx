import type { ReactNode } from 'react'

/** A card without a title has no header (a table that the page heading already names). */
export function Card({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {title !== '' || actions ? (
        <div className="card-head">
          <div className="t">
            {title !== '' ? <h2 className="h3">{title}</h2> : null}
            {subtitle ? <p className="small muted">{subtitle}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  )
}
