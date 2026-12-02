/**
 * What every chart shares: the series palette, nice tick values, the value tags on the right edge,
 * and a crosshair that snaps to the nearest point under the pointer.
 */

import { useState } from "react"

/** Google's dark-theme swatches (the 200 tones), for series. */
export const G = {
  blue: "#8ab4f8",
  red: "#f28b82",
  yellow: "#fdd663",
  green: "#81c995",
  purple: "#c58af9",
  cyan: "#78d9ec",
  orange: "#fcad70",
  pink: "#ff8bcb",
}

/** The RMS desk's own colours. */
export const D = {
  up: "#73c991",
  down: "#ff8a80",
  accent: "#3794ff",
  card: "#1e1e1e",
  grid: "#2a2a2a",
  text: "#cccccc",
  text2: "#9d9d9d",
  text3: "#858585",
}

export function ticks(lo: number, hi: number, n: number): number[] {
  const span = hi - lo
  if (!(span > 0)) return [lo]
  const raw = span / Math.max(1, n)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? mag * 10
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(+v.toFixed(8))
  return out
}

/** Pads a [lo, hi] range by `frac` of its span (or a sliver of its level when flat). */
export function padded(values: readonly number[], frac = 0.08): [number, number] {
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const pad = (hi - lo) * frac || Math.abs(hi) * 0.002 || 1
  return [lo - pad, hi + pad]
}

/** A value tag on a chart's right edge, in its line's colour. */
export function Tag({ x, y, text, fill, ink = "#141414" }: { x: number; y: number; text: string; fill: string; ink?: string }) {
  const w = text.length * 6.4 + 12
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={0} y={-8.5} width={w} height={17} rx={3} fill={fill} />
      <text x={6} y={4} fill={ink} fontSize={10.5} fontWeight={500}>
        {text}
      </text>
    </g>
  )
}

/** The index of the point nearest the pointer, for a chart drawn over `xs` (pixel positions). */
export function useCrosshair(xs: readonly number[]) {
  const [at, setAt] = useState<number | null>(null)
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - box.left
    let best: number | null = null
    let dist = Infinity
    xs.forEach((x, i) => {
      const d = Math.abs(x - px)
      if (d < dist) {
        dist = d
        best = i
      }
    })
    setAt(best)
  }
  return { at, handlers: { onMouseMove: onMove, onMouseLeave: () => setAt(null) } }
}

/** The values under the crosshair (or the latest), as a row of labelled figures over the plot. */
export function Readout({ items }: { items: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="readout">
      {items.map((it) => (
        <span key={it.label}>
          <em style={it.color ? { color: it.color } : undefined}>{it.label}</em>
          <b>{it.value}</b>
        </span>
      ))}
    </div>
  )
}
