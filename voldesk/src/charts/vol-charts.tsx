import { useMemo } from "react"

import { f0, fd, hhmm, shortDate, signed, volPct } from "../fmt"
import { useSize, type RrSample, type TermPoint } from "../hooks"
import type { Surface } from "../vol"
import { D, G, padded, Readout, Tag, ticks, useCrosshair } from "./kit"

/**
 * IV across strikes for one expiry. The thick line is the smile (the out-of-the-money leg at each
 * strike: puts below the forward, calls above); dots are each side's own vol, faint where that side
 * is in the money. The forward and both 25Δ points are marked.
 */
export function SkewChart({ surface }: { surface: Surface | null }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const L = 48
  const R = 16
  const T = 30
  const B = 22
  const iw = Math.max(0, w - L - R)
  const ih = Math.max(0, h - T - B)
  const pts = useMemo(() => surface?.rows.filter((r) => r.smile !== null) ?? [], [surface])
  const k0 = pts[0]?.strike ?? 0
  const k1 = pts.at(-1)?.strike ?? 1
  const x = (k: number) => L + ((k - k0) / (k1 - k0 || 1)) * iw
  const xs = useMemo(() => pts.map((p) => x(p.strike)), [pts, w])
  const { at, handlers } = useCrosshair(xs)

  const plot = useMemo(() => {
    if (!surface || pts.length < 3 || iw < 40 || ih < 40) return null
    const all = surface.rows.flatMap((r) => [r.callIv, r.putIv]).filter((v): v is number => v !== null)
    const [lo, hi] = padded(all.map((v) => v * 100), 0.12)
    const y = (v: number) => T + ((hi - v * 100) / (hi - lo)) * ih
    const smile = pts.map((p) => `${x(p.strike)},${y(p.smile!)}`).join(" ")
    return { lo, hi, y, smile, area: `${x(k0)},${T + ih} ${smile} ${x(k1)},${T + ih}` }
  }, [surface, pts, w, h])

  const cur = at !== null ? pts[at] : null
  const f = surface?.forward ?? 0
  return (
    <div className="plot" ref={ref}>
      <Readout
        items={
          cur
            ? [
                { label: "Strike", value: f0(cur.strike) },
                { label: "Smile", value: `${volPct(cur.smile)}%`, color: G.purple },
                { label: "Call", value: `${volPct(cur.callIv)}%`, color: G.blue },
                { label: "Put", value: `${volPct(cur.putIv)}%`, color: G.red },
                { label: "vs ATM", value: surface?.atmIv != null && cur.smile !== null ? signed((cur.smile - surface.atmIv) * 100) : "–" },
              ]
            : [
                { label: "ATM", value: `${volPct(surface?.atmIv)}%`, color: G.purple },
                { label: "25Δ put", value: `${volPct(surface?.put25?.iv)}%`, color: G.red },
                { label: "25Δ call", value: `${volPct(surface?.call25?.iv)}%`, color: G.blue },
                { label: "Skew", value: surface?.rr25 != null ? signed(surface.rr25) : "–" },
              ]
        }
      />
      {plot && surface ? (
        <svg width={w} height={h} {...handlers}>
          <defs>
            <linearGradient id="smile-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={G.purple} stopOpacity={0.22} />
              <stop offset="1" stopColor={G.purple} stopOpacity={0} />
            </linearGradient>
          </defs>
          <g className="grid">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <line key={v} x1={L} x2={L + iw} y1={plot.y(v / 100)} y2={plot.y(v / 100)} />
            ))}
          </g>
          <g className="axis">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <text key={v} x={L - 8} y={plot.y(v / 100) + 3.5} textAnchor="end">
                {v.toFixed(1)}%
              </text>
            ))}
            {ticks(k0, k1, Math.max(3, Math.floor(iw / 90))).map((k) => (
              <text key={k} x={x(k)} y={h - 6} textAnchor="middle">
                {f0(k)}
              </text>
            ))}
          </g>
          <polygon points={plot.area} fill="url(#smile-fill)" />
          {f >= k0 && f <= k1 ? (
            <g>
              <line x1={x(f)} x2={x(f)} y1={T} y2={T + ih} stroke={D.accent} strokeDasharray="3 3" />
              <text x={x(f) + 5} y={T + ih - 6} fill={D.accent} fontSize={10.5}>
                F {f0(f)}
              </text>
            </g>
          ) : null}
          {surface.rows.map((r) =>
            r.putIv === null ? null : <circle key={`p${r.strike}`} cx={x(r.strike)} cy={plot.y(r.putIv)} r={2.3} fill={G.red} opacity={r.strike <= f ? 0.95 : 0.28} />,
          )}
          {surface.rows.map((r) =>
            r.callIv === null ? null : <circle key={`c${r.strike}`} cx={x(r.strike)} cy={plot.y(r.callIv)} r={2.3} fill={G.blue} opacity={r.strike >= f ? 0.95 : 0.28} />,
          )}
          <polyline points={plot.smile} fill="none" stroke={G.purple} strokeWidth={2} strokeLinejoin="round" />
          {[
            surface.put25 && { k: surface.put25.strike, v: surface.put25.iv, label: `25Δ P ${volPct(surface.put25.iv, 1)}`, c: G.red },
            surface.call25 && { k: surface.call25.strike, v: surface.call25.iv, label: `25Δ C ${volPct(surface.call25.iv, 1)}`, c: G.blue },
          ].map((m) =>
            m && m.k >= k0 && m.k <= k1 ? (
              <g key={m.label}>
                <line x1={x(m.k)} x2={x(m.k)} y1={plot.y(m.v)} y2={T + ih} stroke={m.c} strokeDasharray="2 3" opacity={0.6} />
                <circle cx={x(m.k)} cy={plot.y(m.v)} r={4.5} fill={D.card} stroke={m.c} strokeWidth={1.6} />
                <Tag x={Math.min(Math.max(L, x(m.k) - 34), L + iw - m.label.length * 6.4 - 12)} y={plot.y(m.v) - 16} text={m.label} fill={m.c} />
              </g>
            ) : null,
          )}
          {cur ? (
            <g className="cross">
              <line x1={x(cur.strike)} x2={x(cur.strike)} y1={T} y2={T + ih} />
              <circle cx={x(cur.strike)} cy={plot.y(cur.smile!)} r={3.5} fill={G.purple} />
            </g>
          ) : null}
        </svg>
      ) : (
        <div className="empty">Pricing the smile…</div>
      )}
    </div>
  )
}

/** ATM IV of each expiry against days to it (square-root axis, so the front weeks get room). */
export function TermChart({ points, current, onPick }: { points: readonly TermPoint[]; current: string | undefined; onPick: (expiry: string) => void }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const pts = useMemo(() => points.filter((p): p is TermPoint & { iv: number } => p.iv !== null), [points])
  const L = 48
  const R = 26
  const T = 40
  const B = 34
  const iw = Math.max(0, w - L - R)
  const ih = Math.max(0, h - T - B)
  const dMax = Math.max(1, ...pts.map((p) => p.days))
  const x = (d: number) => L + (Math.sqrt(Math.max(0.25, d)) / Math.sqrt(dMax)) * iw
  const xs = useMemo(() => pts.map((p) => x(p.days)), [pts, w])
  const { at, handlers } = useCrosshair(xs)

  const plot = useMemo(() => {
    if (pts.length < 2 || iw < 40 || ih < 40) return null
    const [lo, hi] = padded(pts.map((p) => p.iv * 100), 0.3)
    const y = (v: number) => T + ((hi - v * 100) / (hi - lo)) * ih
    const line = pts.map((p) => `${x(p.days)},${y(p.iv)}`).join(" ")
    return { lo, hi, y, line, area: `${x(pts[0]!.days)},${T + ih} ${line} ${x(pts.at(-1)!.days)},${T + ih}` }
  }, [pts, w, h])

  const cur = at !== null ? pts[at] : pts.find((p) => p.expiry === current)
  const front = pts[0]
  const back = pts.at(-1)
  return (
    <div className="plot" ref={ref}>
      <Readout
        items={[
          { label: cur ? shortDate(cur.expiry) : "Expiry", value: cur ? `${volPct(cur.iv)}%` : "–", color: G.cyan },
          { label: "Days", value: cur ? String(cur.days) : "–" },
          { label: "25Δ RR", value: cur?.rr != null ? signed(cur.rr) : "–", color: G.orange },
          { label: "Back − front", value: front && back && front !== back ? signed((back.iv - front.iv) * 100) : "–" },
        ]}
      />
      {plot ? (
        <svg width={w} height={h} {...handlers} onClick={() => cur && onPick(cur.expiry)} style={{ cursor: at !== null ? "pointer" : undefined }}>
          <defs>
            <linearGradient id="term-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={G.cyan} stopOpacity={0.2} />
              <stop offset="1" stopColor={G.cyan} stopOpacity={0} />
            </linearGradient>
          </defs>
          <g className="grid">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <line key={v} x1={L} x2={L + iw} y1={plot.y(v / 100)} y2={plot.y(v / 100)} />
            ))}
          </g>
          <g className="axis">
            {ticks(plot.lo, plot.hi, 4).map((v) => (
              <text key={v} x={L - 8} y={plot.y(v / 100) + 3.5} textAnchor="end">
                {v.toFixed(1)}%
              </text>
            ))}
            {pts.map((p) => (
              <text key={p.expiry} x={x(p.days)} y={h - 18} textAnchor="middle" fill={p.expiry === current ? "#e0e0e0" : undefined}>
                {shortDate(p.expiry)}
              </text>
            ))}
            {pts.map((p) => (
              <text key={`d${p.expiry}`} x={x(p.days)} y={h - 5} textAnchor="middle" fontSize={9.5}>
                {p.days}d
              </text>
            ))}
          </g>
          <polygon points={plot.area} fill="url(#term-fill)" />
          <polyline points={plot.line} fill="none" stroke={G.cyan} strokeWidth={2} strokeLinejoin="round" />
          {pts.map((p, i) => {
            const on = p.expiry === current
            const hover = i === at
            return (
              <g key={p.expiry}>
                <circle cx={x(p.days)} cy={plot.y(p.iv)} r={on || hover ? 5.5 : 4} fill={on ? G.cyan : D.card} stroke={G.cyan} strokeWidth={1.8} />
                <text x={x(p.days)} y={plot.y(p.iv) - 11} textAnchor="middle" fill={on || hover ? "#e0e0e0" : D.text2} fontSize={11} fontFamily="var(--mono)">
                  {volPct(p.iv, 1)}
                </text>
              </g>
            )
          })}
        </svg>
      ) : (
        <div className="empty">Pricing each expiry's ATM vol…</div>
      )}
    </div>
  )
}

/** The 25Δ risk reversal through the session (orange), with the butterfly (yellow) for context. */
export function RrChart({ hist }: { hist: readonly RrSample[] }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const L = 8
  const R = 56
  const T = 30
  const B = 20
  const iw = Math.max(0, w - L - R)
  const ih = Math.max(0, h - T - B)
  const t0 = hist[0]?.t ?? 0
  const t1 = hist.at(-1)?.t ?? 1
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * iw
  const xs = useMemo(() => hist.map((s) => x(s.t)), [hist, w])
  const { at, handlers } = useCrosshair(xs)

  const plot = useMemo(() => {
    if (hist.length < 2 || iw < 30 || ih < 20) return null
    const vals = hist.flatMap((s) => (s.bf === null ? [s.rr, 0] : [s.rr, s.bf, 0]))
    const [lo, hi] = padded(vals, 0.15)
    const y = (v: number) => T + ((hi - v) / (hi - lo)) * ih
    return {
      lo,
      hi,
      y,
      rr: hist.map((s) => `${x(s.t)},${y(s.rr)}`).join(" "),
      bf: hist.filter((s) => s.bf !== null).map((s) => `${x(s.t)},${y(s.bf!)}`).join(" "),
    }
  }, [hist, w, h])

  const cur = at !== null ? hist[at] : hist.at(-1)
  return (
    <div className="plot" ref={ref}>
      <Readout
        items={[
          { label: cur ? hhmm(cur.t) : "Session", value: cur ? `${hist.length} pts` : "–" },
          { label: "RR", value: cur ? signed(cur.rr) : "–", color: G.orange },
          { label: "BF", value: cur?.bf != null ? signed(cur.bf) : "–", color: G.yellow },
          { label: "ATM", value: cur?.atm != null ? `${fd(cur.atm * 100, 2)}%` : "–", color: G.purple },
        ]}
      />
      {plot ? (
        <svg width={w} height={h} {...handlers}>
          <g className="grid">
            {ticks(plot.lo, plot.hi, 3).map((v) => (
              <line key={v} x1={L} x2={L + iw} y1={plot.y(v)} y2={plot.y(v)} />
            ))}
          </g>
          <g className="axis">
            {ticks(plot.lo, plot.hi, 3).map((v) => (
              <text key={v} x={L + iw + 8} y={plot.y(v) + 3.5}>
                {signed(v, 1)}
              </text>
            ))}
          </g>
          <line x1={L} x2={L + iw} y1={plot.y(0)} y2={plot.y(0)} stroke="#4a4a4a" strokeDasharray="3 3" />
          {plot.bf ? <polyline points={plot.bf} fill="none" stroke={G.yellow} strokeWidth={1.2} strokeDasharray="3 3" opacity={0.8} /> : null}
          <polyline points={plot.rr} fill="none" stroke={G.orange} strokeWidth={1.8} strokeLinejoin="round" />
          <circle cx={x(hist.at(-1)!.t)} cy={plot.y(hist.at(-1)!.rr)} r={3} fill={G.orange} />
          {at !== null && cur ? (
            <g className="cross">
              <line x1={x(cur.t)} x2={x(cur.t)} y1={T} y2={T + ih} />
              <circle cx={x(cur.t)} cy={plot.y(cur.rr)} r={3.5} fill={G.orange} />
            </g>
          ) : null}
        </svg>
      ) : (
        <div className="empty">The risk reversal draws here as the session runs, a point every 10 s.</div>
      )}
    </div>
  )
}
