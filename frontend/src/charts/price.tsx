import { useMemo } from "react"

import { f0, f2, hhmm, signed } from "../fmt"
import { istMinute, session, useSize, type PriceDay } from "../hooks"
import { D, G, padded, Readout, Tag, ticks, useCrosshair } from "./kit"

/**
 * Today's 5-minute candles with the two references a trader reads price against: the session VWAP
 * (yellow) and the previous close (cyan, dashed). The previous close also splits the plot into a
 * faint green field above it and a faint red one below, so "up or down on the day" reads at a glance.
 */
export function PriceChart({ day, live, underlyingId }: { day: PriceDay | null; live: { ltp?: number; atp?: number } | undefined; underlyingId: string }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const { start, end } = session(underlyingId)
  const L = 10
  const R = 92
  const T = 30
  const B = 22
  const iw = Math.max(0, w - L - R)
  const ih = Math.max(0, h - T - B)

  const data = useMemo(() => {
    if (!day) return null
    const bars = day.bars.map((b) => ({ ...b }))
    const vwap = [...day.vwap]
    const last = bars.at(-1)
    if (last && live?.ltp) {
      last.close = live.ltp
      last.high = Math.max(last.high, live.ltp)
      last.low = Math.min(last.low, live.ltp)
    }
    if (live?.atp && day.hasVolume && vwap.length) vwap[vwap.length - 1] = live.atp
    return { bars, vwap }
  }, [day, live?.ltp, live?.atp])

  const step = (iw / (end - start)) * 5
  const x = (t: number) => L + ((istMinute(t * 1000) - start) / (end - start)) * iw + step / 2
  const xs = useMemo(() => (data ? data.bars.map((b) => x(b.time)) : []), [data, w])
  const { at, handlers } = useCrosshair(xs)

  const plot = useMemo(() => {
    if (!data || !day || data.bars.length === 0 || iw < 40 || ih < 40) return null
    const vals = data.bars.flatMap((b) => [b.high, b.low])
    data.vwap.forEach((v) => v !== null && vals.push(v))
    if (day.prevClose !== null) vals.push(day.prevClose)
    const [lo, hi] = padded(vals)
    const y = (v: number) => T + ((hi - v) / (hi - lo)) * ih
    const vw = data.bars
      .map((b, i) => (data.vwap[i] === null ? null : `${x(b.time)},${y(data.vwap[i]!)}`))
      .filter(Boolean)
      .join(" ")
    const hours: number[] = []
    for (let m = Math.ceil(start / 60) * 60; m < end; m += 60) hours.push(m)
    return { lo, hi, y, vw, hours, cw: Math.max(1.5, Math.min(9, step * 0.64)) }
  }, [data, day, w, h])

  const i = at ?? (data ? data.bars.length - 1 : -1)
  const cur = data?.bars[i]
  const curV = data?.vwap[i] ?? null
  const pc = day?.prevClose ?? null

  return (
    <div className="plot" ref={ref}>
      {cur ? (
        <Readout
          items={[
            { label: at !== null ? hhmm(cur.time * 1000) : "Last", value: f2(cur.close) },
            { label: "O", value: f2(cur.open) },
            { label: "H", value: f2(cur.high) },
            { label: "L", value: f2(cur.low) },
            { label: "vs VWAP", value: curV === null ? "–" : signed(cur.close - curV), color: G.yellow },
            { label: "vs PDC", value: pc === null ? "–" : signed(cur.close - pc), color: G.cyan },
          ]}
        />
      ) : null}
      {plot && data && day ? (
        <svg width={w} height={h} {...handlers}>
          {pc !== null ? (
            <>
              <rect x={L} y={T} width={iw} height={Math.max(0, plot.y(pc) - T)} fill="rgba(115,201,145,0.05)" />
              <rect x={L} y={plot.y(pc)} width={iw} height={Math.max(0, T + ih - plot.y(pc))} fill="rgba(255,138,128,0.05)" />
            </>
          ) : null}
          <g className="grid">
            {ticks(plot.lo, plot.hi, 5).map((v) => (
              <line key={v} x1={L} x2={L + iw} y1={plot.y(v)} y2={plot.y(v)} />
            ))}
          </g>
          <g className="axis">
            {ticks(plot.lo, plot.hi, 5).map((v) => (
              <text key={v} x={L + iw + 8} y={plot.y(v) + 3.5}>
                {f0(v)}
              </text>
            ))}
            {plot.hours.map((m) => (
              <text key={m} x={L + ((m - start) / (end - start)) * iw} y={h - 6} textAnchor="middle">
                {`${String(Math.floor(m / 60)).padStart(2, "0")}:00`}
              </text>
            ))}
          </g>
          {data.bars.map((b) => {
            const col = b.close >= b.open ? D.up : D.down
            const cx = x(b.time)
            return (
              <g key={b.time}>
                <line x1={cx} x2={cx} y1={plot.y(b.high)} y2={plot.y(b.low)} stroke={col} />
                <rect x={cx - plot.cw / 2} y={Math.min(plot.y(b.open), plot.y(b.close))} width={plot.cw} height={Math.max(1, Math.abs(plot.y(b.open) - plot.y(b.close)))} rx={1} fill={col} />
              </g>
            )
          })}
          {pc !== null ? <line x1={L} x2={L + iw} y1={plot.y(pc)} y2={plot.y(pc)} stroke={G.cyan} strokeWidth={1.2} strokeDasharray="6 4" /> : null}
          {plot.vw ? <polyline points={plot.vw} fill="none" stroke={G.yellow} strokeWidth={1.7} strokeLinejoin="round" /> : null}
          {data.bars.length ? <line x1={L} x2={L + iw} y1={plot.y(data.bars.at(-1)!.close)} y2={plot.y(data.bars.at(-1)!.close)} stroke={D.accent} strokeDasharray="1 3" /> : null}
          {pc !== null ? <Tag x={L + iw + 2} y={plot.y(pc)} text={`PDC ${f0(pc)}`} fill={G.cyan} /> : null}
          {(() => {
            const v = data.vwap.filter((z): z is number => z !== null).at(-1)
            return v === undefined ? null : <Tag x={L + iw + 2} y={plot.y(v)} text={`VWAP ${f0(v)}`} fill={G.yellow} />
          })()}
          {data.bars.length ? <Tag x={L + iw + 2} y={plot.y(data.bars.at(-1)!.close)} text={f2(data.bars.at(-1)!.close)} fill={D.accent} ink="#fff" /> : null}
          {at !== null && cur ? (
            <g className="cross">
              <line x1={x(cur.time)} x2={x(cur.time)} y1={T} y2={T + ih} />
            </g>
          ) : null}
        </svg>
      ) : (
        <div className="empty">{day ? "No bars yet today." : "Loading the session…"}</div>
      )}
    </div>
  )
}
