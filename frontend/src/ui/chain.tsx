import { useEffect, useRef } from "react"

import { G } from "../charts/kit"
import { f0, f2, fd, lakh, volPct } from "../fmt"
import type { Row, Surface } from "../vol"

/**
 * Calls left, puts right, strikes in the middle. Each side's open interest is a bar growing away
 * from the strike column; in-the-money cells sit on a faint blue wash; the ATM row is ringed in the
 * accent. The table centres on the money once per expiry and leaves the scroll to the user after.
 */
export function ChainTable({ surface, fallback }: { surface: Surface | null; fallback: readonly { strike: number; call: string; put: string }[] }) {
  const box = useRef<HTMLDivElement>(null)
  const centred = useRef("")
  const rows: Row[] =
    surface?.rows ??
    fallback.map((l) => ({ strike: l.strike, call: l.call, put: l.put, callLtp: null, putLtp: null, callIv: null, putIv: null, callDelta: null, putDelta: null, callOi: null, putOi: null, callOiChg: null, putOiChg: null, smile: null }))
  const f = surface?.forward ?? null
  const atm = surface?.atmStrike ?? null
  const maxOi = Math.max(1, ...rows.map((r) => Math.max(r.callOi ?? 0, r.putOi ?? 0)))

  useEffect(() => {
    const key = `${rows[0]?.call}|${atm !== null}`
    if (atm === null || centred.current === key || !box.current) return
    const tr = box.current.querySelector<HTMLElement>(`tr[data-k="${atm}"]`)
    if (!tr) return
    box.current.scrollTop = tr.offsetTop - box.current.clientHeight / 2 + tr.clientHeight / 2
    centred.current = key
  })

  if (rows.length === 0) return <div className="empty">Loading the chain…</div>
  return (
    <div className="chain" ref={box}>
      <table>
        <thead>
          <tr className="sides">
            <th colSpan={5} className="call-side">
              Calls
            </th>
            <th />
            <th colSpan={5} className="put-side">
              Puts
            </th>
          </tr>
          <tr>
            <th>OI</th>
            <th>ΔOI</th>
            <th>IV</th>
            <th>Δ</th>
            <th>LTP</th>
            <th className="k">Strike</th>
            <th>LTP</th>
            <th>Δ</th>
            <th>IV</th>
            <th>ΔOI</th>
            <th>OI</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ci = f !== null && r.strike < f ? "itm" : ""
            const pi = f !== null && r.strike > f ? "itm" : ""
            return (
              <tr key={r.strike} data-k={r.strike} className={r.strike === atm ? "atm" : undefined}>
                <td className={`oi ${ci}`}>
                  <i style={{ right: 0, width: `${((r.callOi ?? 0) / maxOi) * 100}%`, background: G.blue }} />
                  <span>{lakh(r.callOi)}</span>
                </td>
                <td className={`${ci} ${r.callOiChg === null ? "" : r.callOiChg >= 0 ? "up" : "down"}`}>{lakh(r.callOiChg)}</td>
                <td className={ci} style={{ color: G.blue }}>
                  {volPct(r.callIv, 1)}
                </td>
                <td className={`dim ${ci}`}>{fd(r.callDelta, 2)}</td>
                <td className={`ltp ${ci}`}>{f2(r.callLtp)}</td>
                <td className="k">
                  {f0(r.strike)}
                  {r.strike === atm ? <em>ATM</em> : null}
                </td>
                <td className={`ltp ${pi}`}>{f2(r.putLtp)}</td>
                <td className={`dim ${pi}`}>{fd(r.putDelta, 2)}</td>
                <td className={pi} style={{ color: G.red }}>
                  {volPct(r.putIv, 1)}
                </td>
                <td className={`${pi} ${r.putOiChg === null ? "" : r.putOiChg >= 0 ? "up" : "down"}`}>{lakh(r.putOiChg)}</td>
                <td className={`oi ${pi}`}>
                  <i style={{ left: 0, width: `${((r.putOi ?? 0) / maxOi) * 100}%`, background: G.red }} />
                  <span>{lakh(r.putOi)}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Put/call OI ratio and max pain over the strikes shown. */
export function chainStats(surface: Surface | null): { pcr: number | null; maxPain: number | null } {
  if (!surface) return { pcr: null, maxPain: null }
  const rows = surface.rows.filter((r) => r.callOi !== null && r.putOi !== null)
  if (rows.length === 0) return { pcr: null, maxPain: null }
  const c = rows.reduce((a, r) => a + r.callOi!, 0)
  const p = rows.reduce((a, r) => a + r.putOi!, 0)
  let best: number | null = null
  let pain = Infinity
  for (const at of rows) {
    const paid = rows.reduce((a, r) => a + r.callOi! * Math.max(0, at.strike - r.strike) + r.putOi! * Math.max(0, r.strike - at.strike), 0)
    if (paid < pain) {
      pain = paid
      best = at.strike
    }
  }
  return { pcr: c > 0 ? p / c : null, maxPain: best }
}
