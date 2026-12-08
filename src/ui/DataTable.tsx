export interface Column {
  key: string
  header: string
  /** Right-aligned tabular numbers. */
  numeric?: boolean
}

/** Dense table, 32 px rows. Values are shown as text; null is an empty cell. */
export function DataTable({ columns, rows, label }: { columns: Column[]; rows: Record<string, unknown>[]; label: string }) {
  const text = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 6 }) : String(v))
  return (
    <div className="tbl-wrap dense">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.numeric ? 'r' : ''}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key} className={c.numeric ? 'r' : ''} title={text(r[c.key])}>
                  {text(r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
