import { useEffect, useState } from 'react'
import type { Palette } from './chart-option'

const VARS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'] as const
/** The palette comes from the design tokens at render time, so a theme change only needs a new read. */
export function readPalette(el: Element = document.documentElement): Palette {
  const css = getComputedStyle(el)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return { series: VARS.map(v), text: v('--ux-ink'), muted: v('--ux-ink-2'), line: v('--ux-line'), surface: v('--ux-surface') }
}

/** Re-reads the palette whenever the theme attribute on <html> changes. */
export function usePalette(): Palette {
  const [palette, setPalette] = useState(() => readPalette())
  useEffect(() => {
    const obs = new MutationObserver(() => setPalette(readPalette()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => obs.disconnect()
  }, [])
  return palette
}

