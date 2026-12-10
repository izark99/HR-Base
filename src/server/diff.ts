export interface Change {
  kind: 'added' | 'removed' | 'changed'
  /** `semantic.metrics[headcount].form.aggregation`: sections by name, list items by their id. */
  path: string
  before?: string
  after?: string
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const hasIds = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof x['id'] === 'string') && new Set(v.map((x) => (x as { id: string }).id)).size === v.length
const short = (v: unknown) => {
  const s = JSON.stringify(v) ?? 'undefined'
  return s.length > 80 ? `${s.slice(0, 77)}...` : s
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Difference of two config bundles by object id: a list item is matched by its id, not by its position. */
export function diffBundles(a: unknown, b: unknown, path = ''): Change[] {
  if (isObj(a) && isObj(b)) {
    const out: Change[] = []
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const p = path ? `${path}.${k}` : k
      if (!(k in b)) out.push({ kind: 'removed', path: p, before: short(a[k]) })
      else if (!(k in a)) out.push({ kind: 'added', path: p, after: short(b[k]) })
      else out.push(...diffBundles(a[k], b[k], p))
    }
    return out
  }
  if (hasIds(a) && hasIds(b)) {
    const out: Change[] = []
    const ids = (l: Record<string, unknown>[]) => l.map((x) => x['id'] as string)
    const ia = ids(a)
    const ib = ids(b)
    for (const x of a) if (!ib.includes(x['id'] as string)) out.push({ kind: 'removed', path: `${path}[${String(x['id'])}]`, before: short(x) })
    for (const x of b) if (!ia.includes(x['id'] as string)) out.push({ kind: 'added', path: `${path}[${String(x['id'])}]`, after: short(x) })
    for (const x of a) {
      const y = b.find((z) => z['id'] === x['id'])
      if (y) out.push(...diffBundles(x, y, `${path}[${String(x['id'])}]`))
    }
    const common = (l: string[], other: string[]) => l.filter((i) => other.includes(i))
    if (!same(common(ia, ib), common(ib, ia))) out.push({ kind: 'changed', path: `${path} (order)`, before: common(ia, ib).join(', '), after: common(ib, ia).join(', ') })
    return out
  }
  return same(a, b) ? [] : [{ kind: 'changed', path, before: short(a), after: short(b) }]
}

/** The top-level section a change belongs to (pipeline, semantic, report, dashboard, i18n). */
export const sectionOf = (c: Change) => c.path.split(/[.[ ]/)[0] ?? ''
