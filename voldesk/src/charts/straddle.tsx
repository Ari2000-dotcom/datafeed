import { useMemo } from "react"

import type { StraddleBar } from "../feed"
import { f0, f2, fd, hhmm } from "../fmt"
import { istMinute, session, useSize } from "../hooks"
import { D, G, padded, Readout, Tag, ticks, useCrosshair } from "./kit"

/**
 * The session's ATM straddle, minute by minute: the straddle and its VWAP on top, the ATM implied
 * vol below. A strike roll (the money moved to the next strike) is a faint tick on the time axis.
 */
export function StraddleChart({ bars, underlyingId }: { bars: readonly StraddleBar[]; underlyingId: string }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const { start, end } = session(underlyingId)
  const L = 10
  const R = 70
  const T = 30
  const B = 22
  const GAP = 14
  const iw = Math.max(0, w - L - R)
  const ih = Math.max(0, h - T - B - GAP)
  const topH = ih * 0.68
  const lowH = ih - topH
  const x = (t: number) => L + ((istMinute(t) - start) / (end - start)) * iw
  const xs = useMemo(() => bars.map((b) => x(b.t)), [bars, w])
  const { at, handlers } = useCrosshair(xs)

  const plot = useMemo(() => {
    if (bars.length < 2 || iw < 40 || ih < 60) return null
    const [lo, hi] = padded(bars.flatMap((b) => (b.vwap === null ? [b.straddle] : [b.straddle, b.vwap])))
    const y = (v: number) => T + ((hi - v) / (hi - lo)) * topH
    const ivs = bars.map((b) => b.iv).filter((v): v is number => v !== null)
    const [ilo, ihi] = ivs.length ? padded(ivs, 0.15) : [0, 1]
    const yi = (v: number) => T + topH + GAP + ((ihi - v) / (ihi - ilo)) * lowH
    const line = (pts: [number, number][]) => pts.map((p) => p.join(",")).join(" ")
    const strad = line(bars.map((b) => [x(b.t), y(b.straddle)]))
    const area = `${x(bars[0]!.t)},${T + topH} ${strad} ${x(bars.at(-1)!.t)},${T + topH}`
    const vwap = line(bars.filter((b) => b.vwap !== null).map((b) => [x(b.t), y(b.vwap!)]))
    const iv = line(bars.filter((b) => b.iv !== null).map((b) => [x(b.t), yi(b.iv!)]))
    const rolls = bars.filter((b, i) => i > 0 && b.strike !== bars[i - 1]!.strike)
    const last = bars.at(-1)!
    const hours: number[] = []
    for (let m = Math.ceil(start / 60) * 60; m < end; m += 60) hours.push(m)
    return { y, yi, lo, hi, ilo, ihi, strad, area, vwap, iv, rolls, last, hours }
  }, [bars, w, h])

  const cur = at !== null ? bars[at] : bars.at(-1)

  return (
    <div className="plot" ref={ref}>
      {cur ? (
        <Readout
          items={[
            { label: at !== null ? hhmm(cur.t) : "Now", value: `K ${f0(cur.strike)}` },
            { label: "Straddle", value: f2(cur.straddle), color: G.pink },
            { label: "VWAP", value: f2(cur.vwap), color: G.yellow },
            { label: "IV", value: `${fd(cur.iv, 2)}%`, color: G.purple },
            { label: "Spot", value: f2(cur.spot) },
          ]}
        />
      ) : null}
      {plot ? (
        <svg width={w} height={h} {...handlers}>
          <defs>
            <linearGradient id="strad-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={G.pink} stopOpacity={0.2} />
              <stop offset="1" stopColor={G.pink} stopOpacity={0} />
            </linearGradient>
          </defs>
          <g className="grid">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <line key={`a${v}`} x1={L} x2={L + iw} y1={plot.y(v)} y2={plot.y(v)} />
            ))}
            <line x1={L} x2={L + iw} y1={T + topH + GAP / 2} y2={T + topH + GAP / 2} className="split" />
          </g>
          <g className="axis">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <text key={`a${v}`} x={L + iw + 8} y={plot.y(v) + 3.5}>
                {f0(v)}
              </text>
            ))}
            {ticks(plot.ilo, plot.ihi, 2).map((v) => (
              <text key={`i${v}`} x={L + iw + 8} y={plot.yi(v) + 3.5}>
                {v.toFixed(1)}%
              </text>
            ))}
            {plot.hours.map((m) => (
              <text key={m} x={L + ((m - start) / (end - start)) * iw} y={h - 6} textAnchor="middle">
                {`${String(Math.floor(m / 60)).padStart(2, "0")}:00`}
              </text>
            ))}
          </g>
          {plot.rolls.map((b) => (
            <line key={b.t} x1={x(b.t)} x2={x(b.t)} y1={T + topH - 6} y2={T + topH} stroke={D.text3} strokeWidth={1} />
          ))}
          <polygon points={plot.area} fill="url(#strad-fill)" />
          <polyline points={plot.vwap} fill="none" stroke={G.yellow} strokeWidth={1.3} strokeDasharray="4 3" />
          <polyline points={plot.strad} fill="none" stroke={G.pink} strokeWidth={1.8} strokeLinejoin="round" />
          <polyline points={plot.iv} fill="none" stroke={G.purple} strokeWidth={1.5} strokeLinejoin="round" />
          <Tag x={L + iw + 2} y={plot.y(plot.last.straddle)} text={f2(plot.last.straddle)} fill={G.pink} />
          {plot.last.iv !== null ? <Tag x={L + iw + 2} y={plot.yi(plot.last.iv)} text={`${plot.last.iv.toFixed(2)}%`} fill={G.purple} /> : null}
          {at !== null && cur ? (
            <g className="cross">
              <line x1={x(cur.t)} x2={x(cur.t)} y1={T} y2={T + ih + GAP} />
              <circle cx={x(cur.t)} cy={plot.y(cur.straddle)} r={3.5} fill={G.pink} />
              {cur.iv !== null ? <circle cx={x(cur.t)} cy={plot.yi(cur.iv)} r={3} fill={G.purple} /> : null}
            </g>
          ) : null}
        </svg>
      ) : (
        <div className="empty">Waiting for the straddle feed…</div>
      )}
    </div>
  )
}
