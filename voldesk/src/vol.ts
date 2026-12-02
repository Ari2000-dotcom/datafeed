/**
 * Option maths. Black-76 on the forward, undiscounted (an index option's rate effect is far below
 * what a screen shows), so every vol here is consistent with put-call parity on the same forward.
 */

import type { ChainLeg, Quote } from "./feed"

const SQRT_2PI = Math.sqrt(2 * Math.PI)

/** Standard normal CDF (Abramowitz-Stegun 26.2.17, error under 7.5e-8). */
export function ncdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = Math.exp((-x * x) / 2) / SQRT_2PI
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - p : p
}

export function bs76(f: number, k: number, t: number, sigma: number, call: boolean): number {
  const sd = sigma * Math.sqrt(t)
  const d1 = (Math.log(f / k) + 0.5 * sd * sd) / sd
  const d2 = d1 - sd
  return call ? f * ncdf(d1) - k * ncdf(d2) : k * ncdf(-d2) - f * ncdf(-d1)
}

export function delta(f: number, k: number, t: number, sigma: number, call: boolean): number {
  const sd = sigma * Math.sqrt(t)
  const n = ncdf((Math.log(f / k) + 0.5 * sd * sd) / sd)
  return call ? n : n - 1
}

/** The vol that prices the option at `price` (bisection, 60 steps); null below intrinsic or above 500%. */
export function iv(price: number, f: number, k: number, t: number, call: boolean): number | null {
  if (!(price > 0 && f > 0 && k > 0 && t > 0)) return null
  if (price <= Math.max(0, call ? f - k : k - f) + 1e-9) return null
  let lo = 1e-4
  let hi = 5
  if (bs76(f, k, t, hi, call) < price) return null
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (bs76(f, k, t, mid, call) < price) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** Years to the expiry's close: 15:30 IST, 23:30 on MCX. Never under one minute. */
export function yearsTo(expiry: string, mcx: boolean, now = Date.now()): number {
  const close = Date.parse(`${expiry}T${mcx ? "23:30" : "15:30"}:00+05:30`)
  return Math.max(close - now, 60_000) / (365 * 86_400_000)
}

// --- the surface of one expiry -----------------------------------------------------------------

export interface Row {
  strike: number
  call: string
  put: string
  callLtp: number | null
  putLtp: number | null
  callIv: number | null
  putIv: number | null
  callDelta: number | null
  putDelta: number | null
  callOi: number | null
  putOi: number | null
  callOiChg: number | null
  putOiChg: number | null
  /** The out-of-the-money side's vol: the smile's point at this strike. */
  smile: number | null
}

export interface Wing {
  iv: number
  strike: number
}

export interface Surface {
  forward: number
  years: number
  rows: Row[]
  atmStrike: number
  atmIv: number | null
  call25: Wing | null
  put25: Wing | null
  /** 25Δ call vol minus 25Δ put vol, vol points. */
  rr25: number | null
  /** 25Δ wings' average over ATM, vol points. */
  bf25: number | null
  /** ATM call + put at the ATM strike. */
  straddle: number | null
}

const mid = (q: Quote | undefined): number | null => {
  if (!q) return null
  if (q.bid && q.ask && q.bid > 0 && q.ask >= q.bid && (q.ask - q.bid) / q.ask < 0.25) return (q.bid + q.ask) / 2
  return q.ltp > 0 ? q.ltp : null
}

/** Put-call parity, F = K + C - P, averaged over the (up to) three strikes nearest `spot` with both legs. */
export function forwardOf(legs: readonly ChainLeg[], quotes: ReadonlyMap<string, Quote>, spot: number): number | null {
  const near = [...legs].sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))
  const f: number[] = []
  for (const l of near) {
    const c = mid(quotes.get(l.call))
    const p = mid(quotes.get(l.put))
    if (c !== null && p !== null) f.push(l.strike + c - p)
    if (f.length === 3) break
  }
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null
}

function lerp(pts: readonly { x: number; y: number }[], x: number): number | null {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    if ((x - a.x) * (x - b.x) <= 0) return b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
  }
  return null
}

export function surfaceOf(legs: readonly ChainLeg[], quotes: ReadonlyMap<string, Quote>, forward: number, years: number): Surface {
  const rows: Row[] = legs.map((l) => {
    const cq = quotes.get(l.call)
    const pq = quotes.get(l.put)
    const cp = mid(cq)
    const pp = mid(pq)
    const civ = cp === null ? null : iv(cp, forward, l.strike, years, true)
    const piv = pp === null ? null : iv(pp, forward, l.strike, years, false)
    return {
      strike: l.strike,
      call: l.call,
      put: l.put,
      callLtp: cq?.ltp ?? null,
      putLtp: pq?.ltp ?? null,
      callIv: civ,
      putIv: piv,
      callDelta: civ === null ? null : delta(forward, l.strike, years, civ, true),
      putDelta: piv === null ? null : delta(forward, l.strike, years, piv, false),
      callOi: cq?.oi ?? null,
      putOi: pq?.oi ?? null,
      callOiChg: cq?.oi !== undefined && cq.prevOi !== undefined ? cq.oi - cq.prevOi : null,
      putOiChg: pq?.oi !== undefined && pq.prevOi !== undefined ? pq.oi - pq.prevOi : null,
      smile: l.strike >= forward ? (civ ?? piv) : (piv ?? civ),
    }
  })

  const atmStrike = rows.reduce((b, r) => (Math.abs(r.strike - forward) < Math.abs(b - forward) ? r.strike : b), rows[0]?.strike ?? forward)
  const atmRow = rows.find((r) => r.strike === atmStrike)
  const atmIv = lerp(rows.filter((r) => r.smile !== null).map((r) => ({ x: r.strike, y: r.smile! })), forward) ?? atmRow?.smile ?? null

  const wing = (call: boolean): Wing | null => {
    const pts = rows
      .filter((r) => (call ? r.callDelta !== null && r.strike >= forward : r.putDelta !== null && r.strike <= forward))
      .map((r) => (call ? { d: r.callDelta!, v: r.callIv!, k: r.strike } : { d: r.putDelta!, v: r.putIv!, k: r.strike }))
      .sort((a, b) => a.d - b.d)
    const target = call ? 0.25 : -0.25
    const v = lerp(pts.map((p) => ({ x: p.d, y: p.v })), target)
    const k = lerp(pts.map((p) => ({ x: p.d, y: p.k })), target)
    return v === null || k === null ? null : { iv: v, strike: k }
  }
  const call25 = wing(true)
  const put25 = wing(false)

  return {
    forward,
    years,
    rows,
    atmStrike,
    atmIv,
    call25,
    put25,
    rr25: call25 && put25 ? (call25.iv - put25.iv) * 100 : null,
    bf25: call25 && put25 && atmIv !== null ? ((call25.iv + put25.iv) / 2 - atmIv) * 100 : null,
    straddle: atmRow && atmRow.callLtp !== null && atmRow.putLtp !== null ? atmRow.callLtp + atmRow.putLtp : null,
  }
}
