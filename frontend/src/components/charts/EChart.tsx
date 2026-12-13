import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { useAppStore } from '@/store/useAppStore'
import { cn } from '@/lib/utils'

interface EChartProps {
  option: EChartsOption
  className?: string
  height?: number | string
}

export function EChart({ option, className, height = 240 }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const theme = useAppStore((s) => s.theme)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const instance = echarts.init(el, undefined, { renderer: 'canvas' })
    chartRef.current = instance

    const ro = new ResizeObserver(() => {
      instance.resize()
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      instance.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return

    const isDark = theme === 'dark'
    const textColor = '#71717a'
    const splitLineColor = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)'
    const tooltipBg = isDark ? '#18181b' : '#ffffff'
    const tooltipBorder = isDark ? 'rgba(255,255,255,0.1)' : '#e4e4e7'
    const tooltipText = isDark ? '#f4f4f5' : '#18181b'

    chart.setOption(
      {
        backgroundColor: 'transparent',
        textStyle: { color: textColor, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11 },
        tooltip: {
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: tooltipText, fontSize: 12 },
        },
        xAxis: {
          axisLine: { lineStyle: { color: splitLineColor } },
          axisLabel: { color: textColor },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        yAxis: {
          axisLine: { show: false },
          axisLabel: { color: textColor },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        ...option,
      },
      true,
    )
  }, [option, theme])

  return (
    <div
      ref={containerRef}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
      className={cn('w-full', className)}
    />
  )
}
