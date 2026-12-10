import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'
import { useEffect, useRef, useState } from 'react'

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, SVGRenderer])

/** One ECharts instance (SVG renderer) that follows its box. The option is built elsewhere, by a pure function. */
export function EChart({ build, label }: { build: (width: number) => Record<string, unknown>; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const chart = useRef<echarts.ECharts | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const c = echarts.init(el, undefined, { renderer: 'svg' })
    chart.current = c
    const obs = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      c.resize()
    })
    obs.observe(el)
    setWidth(el.clientWidth)
    return () => {
      obs.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [])
  useEffect(() => {
    if (width > 0) chart.current?.setOption(build(width), true)
  }, [build, width])
  return <div className="chart-box" ref={box} role="img" aria-label={label} />
}
