import type { DetectStep, PipelineSource } from '../config/types'
import { normText } from './text'

export const DEFAULT_SCAN_ROWS = 10

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** True when every condition given in the detect step holds. A step with no condition matches nothing. */
export function matchesDetect(step: DetectStep, fileName: string, rows: unknown[][]): boolean {
  if (step.file_name_regex === undefined && !step.headers_all && !step.headers_any) return false
  if (step.file_name_regex !== undefined && !new RegExp(step.file_name_regex, 'iu').test(baseName(fileName))) return false
  const cells = new Set<string>()
  for (const row of rows.slice(0, step.max_scan_rows ?? DEFAULT_SCAN_ROWS)) for (const c of row) cells.add(normText(c))
  cells.delete('')
  if (step.headers_all && !step.headers_all.every((h) => cells.has(normText(h)))) return false
  if (step.headers_any && !step.headers_any.some((h) => cells.has(normText(h)))) return false
  if (step.headers_none?.some((h) => cells.has(normText(h)))) return false
  return true
}

export type DetectResult = { kind: 'found'; sourceId: string } | { kind: 'none' } | { kind: 'ambiguous'; sourceIds: string[] }

/** Picks the source whose detect step matches the file. Two matches is an error the user must fix in the config. */
export function detectSource(sources: PipelineSource[], fileName: string, rows: unknown[][]): DetectResult {
  const hits = sources
    .filter((s) => {
      const step = s.steps.find((x): x is DetectStep => x.type === 'detect')
      return step !== undefined && matchesDetect(step, fileName, rows)
    })
    .map((s) => s.id)
  if (hits.length === 0) return { kind: 'none' }
  const [only] = hits
  return hits.length === 1 && only !== undefined ? { kind: 'found', sourceId: only } : { kind: 'ambiguous', sourceIds: hits }
}
