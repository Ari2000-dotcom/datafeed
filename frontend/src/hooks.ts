import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { feed, type Candle, type ChainLeg, type Quote, type StraddleBar, type TopicMessage, type Underlying } from "./feed"
import { forwardOf, surfaceOf, yearsTo, type Surface } from "./vol"

export const istDate = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10)
export const istMinute = (ms: number) => {
  const d = new Date(ms + 5.5 * 3600_000)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}
export const session = (id: string) => (id.startsWith("mcx:") ? { start: 9 * 60, end: 23 * 60 + 30 } : { start: 9 * 60 + 15, end: 15 * 60 + 30 })
export const daysTo = (ymd: string) => Math.max(0, Math.ceil((Date.parse(`${ymd}T15:30:00+05:30`) - Date.now()) / 86_400_000))

export function useStatus() {
  return useSyncExternalStore(feed.onStatus, feed.status)
}

export function useQuote(id: string | null | undefined): Quote | undefined {
  const [, bump] = useState(0)
  useEffect(() => (id ? feed.watch(id, () => bump((n) => n + 1)) : undefined), [id])
  return id ? feed.quote(id) : undefined
}

/** Many quotes at once, re-read at most every `ms` so a 50-leg chain does not re-render per tick. */
export function useQuotes(ids: readonly string[], ms = 400): ReadonlyMap<string, Quote> {
  const key = ids.join(",")
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!key) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const bump = () => {
      if (timer === undefined) timer = setTimeout(() => ((timer = undefined), setVersion((v) => v + 1)), ms)
    }
    const offs = key.split(",").map((id) => feed.watch(id, bump))
    bump()
    return () => {
      offs.forEach((off) => off())
      clearTimeout(timer)
    }
  }, [key, ms])
  return useMemo(() => {
    const m = new Map<string, Quote>()
    for (const id of key ? key.split(",") : []) {
      const q = feed.quote(id)
      if (q) m.set(id, q)
    }
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version])
}

export function useUniverse(): Underlying[] {
  const status = useStatus()
  const [list, setList] = useState<Underlying[]>([])
  useEffect(() => {
    if (status !== "open" && status !== "demo") return
    let off = false
    feed.universe().then((l) => !off && setList(l), () => undefined)
    return () => {
      off = true
    }
  }, [status])
  return list
}

const chainCache = new Map<string, Promise<{ reference: string | null; strikes: ChainLeg[] }>>()
export function chainOf(underlying: string, expiry: string) {
  const key = `${underlying}|${expiry}`
  let p = chainCache.get(key)
  if (!p) {
    p = feed.chain(underlying, expiry).then((r) => ({ reference: r.reference, strikes: [...r.strikes].sort((a, b) => a.strike - b.strike) }))
    p.catch(() => chainCache.delete(key))
    chainCache.set(key, p)
  }
  return p
}

export function useChain(underlying: string | undefined, expiry: string | undefined) {
  const status = useStatus()
  const [state, setState] = useState<{ key: string; reference: string | null; strikes: ChainLeg[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = `${underlying}|${expiry}`
  useEffect(() => {
    if (!underlying || !expiry || (status !== "open" && status !== "demo")) return
    let off = false
    setError(null)
    chainOf(underlying, expiry).then(
      (r) => !off && setState({ key, ...r }),
      (e: Error) => !off && setError(e.message),
    )
    return () => {
      off = true
    }
  }, [underlying, expiry, status, key])
  return state && state.key === key ? { reference: state.reference, strikes: state.strikes, error } : { reference: null, strikes: null, error }
}

export function nearestIndex(legs: readonly ChainLeg[] | null, spot: number | undefined): number | null {
  if (!legs?.length || spot === undefined) return null
  let best = 0
  legs.forEach((l, i) => Math.abs(l.strike - spot) < Math.abs(legs[best]!.strike - spot) && (best = i))
  return best
}

/** The expiry's surface from a window of strikes around the money, priced live. */
export function useSurface(legs: readonly ChainLeg[], spot: number | undefined, expiry: string | undefined, mcx: boolean, ms = 400) {
  const ids = useMemo(() => legs.flatMap((l) => [l.call, l.put]), [legs])
  const quotes = useQuotes(ids, ms)
  return useMemo<Surface | null>(() => {
    if (!expiry || spot === undefined || legs.length === 0) return null
    const f = forwardOf(legs, quotes, spot)
    return f === null ? null : surfaceOf(legs, quotes, f, yearsTo(expiry, mcx))
  }, [legs, quotes, spot, expiry, mcx])
}

/** The hub's ATM straddle of the session, minute by minute, live. */
export function useStraddle(underlying: string | undefined, expiry: string | undefined): StraddleBar[] {
  const [bars, setBars] = useState<StraddleBar[]>([])
  useEffect(() => {
    setBars([])
    if (!underlying || !expiry) return
    let list: StraddleBar[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      timer = undefined
      setBars([...list])
    }
    const off = feed.listen(`straddle:${underlying}:${expiry}`, (m: TopicMessage) => {
      if (m.t === "straddle_snapshot" && Array.isArray(m.bars)) list = (m.bars as StraddleBar[]).slice()
      else if (m.t === "straddle" && m.bar) {
        const b = m.bar as StraddleBar
        if (list.length && list[list.length - 1]!.t === b.t) list[list.length - 1] = b
        else list.push(b)
      } else return
      if (timer === undefined) timer = setTimeout(flush, 500)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [underlying, expiry])
  return bars
}

export interface PriceDay {
  id: string
  bars: Candle[]
  vwap: (number | null)[]
  prevClose: number | null
  hasVolume: boolean
}

function bucket(candles: readonly Candle[], minutes: number): Candle[] {
  const out: Candle[] = []
  for (const c of candles) {
    const slot = Math.floor(c.time / (minutes * 60)) * minutes * 60
    const last = out.at(-1)
    if (last && last.time === slot) {
      last.high = Math.max(last.high, c.high)
      last.low = Math.min(last.low, c.low)
      last.close = c.close
      last.volume += c.volume
    } else out.push({ ...c, time: slot })
  }
  return out
}

/** Today's session of the first of `ids` that has data: 5-minute bars, VWAP from the open, previous close. */
export function usePriceDay(ids: readonly (string | null)[]): PriceDay | null {
  const key = ids.filter(Boolean).join("|")
  const [day, setDay] = useState<PriceDay | null>(null)
  useEffect(() => {
    setDay(null)
    if (!key) return
    let off = false
    const load = async () => {
      for (const id of key.split("|")) {
        try {
          const now = Date.now()
          const all = await feed.candles(id, "1m", istDate(now - 6 * 86_400_000), istDate(now))
          const { start, end } = session(id)
          const byDay = new Map<string, Candle[]>()
          for (const c of all) {
            const m = istMinute(c.time * 1000)
            if (m < start || m >= end) continue
            const d = istDate(c.time * 1000)
            if (!byDay.has(d)) byDay.set(d, [])
            byDay.get(d)!.push(c)
          }
          const days = [...byDay.keys()].sort()
          const today = byDay.get(days.at(-1) ?? "")
          if (!today?.length) continue
          const prevClose = byDay.get(days.at(-2) ?? "")?.at(-1)?.close ?? null
          let pv = 0
          let vol = 0
          const at = new Map<number, number | null>()
          for (const c of today) {
            pv += ((c.high + c.low + c.close) / 3) * c.volume
            vol += c.volume
            at.set(Math.floor(c.time / 300) * 300, vol > 0 ? pv / vol : null)
          }
          const bars = bucket(today, 5)
          if (!off) setDay({ id, bars, vwap: bars.map((b) => at.get(b.time) ?? null), prevClose, hasVolume: vol > 0 })
          return
        } catch {
          // Next instrument.
        }
      }
    }
    void load()
    const timer = setInterval(() => void load(), 60_000)
    return () => {
      off = true
      clearInterval(timer)
    }
  }, [key])
  return day
}

export interface TermPoint {
  expiry: string
  days: number
  iv: number | null
  rr: number | null
}

/** ATM vol (and, where the wings price, the 25Δ risk reversal) of each expiry. */
export function useTerm(u: Underlying | undefined, expiries: readonly string[], spot: number | undefined): TermPoint[] {
  const status = useStatus()
  const [chains, setChains] = useState<Record<string, ChainLeg[]>>({})
  const key = u ? `${u.id}|${expiries.join(",")}` : ""
  useEffect(() => {
    setChains({})
    if (!u || (status !== "open" && status !== "demo")) return
    let off = false
    for (const e of expiries) chainOf(u.id, e).then((r) => !off && setChains((s) => ({ ...s, [e]: r.strikes })), () => undefined)
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, status])

  // Five strikes around the money per expiry; only re-picked when the spot moves a whole strike.
  const spotKey = spot === undefined ? null : Math.round(spot)
  const near = useMemo(() => {
    const out: Record<string, ChainLeg[]> = {}
    if (spotKey === null) return out
    for (const [e, legs] of Object.entries(chains)) {
      const i = nearestIndex(legs, spotKey)
      if (i !== null) out[e] = legs.slice(Math.max(0, i - 2), i + 3)
    }
    return out
  }, [chains, spotKey])
  const ids = useMemo(() => Object.values(near).flatMap((l) => l.flatMap((x) => [x.call, x.put])), [near])
  const quotes = useQuotes(ids, 1000)
  const mcx = u?.id.startsWith("mcx:") ?? false

  return expiries.map((e) => {
    const legs = near[e]
    const f = legs && spot !== undefined ? forwardOf(legs, quotes, spot) : null
    const s = legs && f !== null ? surfaceOf(legs, quotes, f, yearsTo(e, mcx)) : null
    return { expiry: e, days: daysTo(e), iv: s?.atmIv ?? null, rr: s?.rr25 ?? null }
  })
}

export interface RrSample {
  t: number
  rr: number
  bf: number | null
  atm: number | null
}

/** The session's 25Δ risk reversal, sampled every 10 s, kept while the tab is open. */
export function useRrHistory(key: string, s: Surface | null): RrSample[] {
  const store = `voldesk:rr:${key}:${istDate(Date.now())}`
  const read = () => {
    try {
      return JSON.parse(sessionStorage.getItem(store) ?? "[]") as RrSample[]
    } catch {
      return []
    }
  }
  const [hist, setHist] = useState<RrSample[]>(read)
  const latest = useRef(s)
  latest.current = s
  useEffect(() => {
    setHist(read())
    const take = () => {
      const cur = latest.current
      if (!cur || cur.rr25 === null) return
      setHist((h) => {
        const next = [...h, { t: Date.now(), rr: cur.rr25!, bf: cur.bf25, atm: cur.atmIv }].slice(-2000)
        try {
          sessionStorage.setItem(store, JSON.stringify(next))
        } catch {
          // A convenience only.
        }
        return next
      })
    }
    const first = setTimeout(take, 2000)
    const every = setInterval(take, 10_000)
    return () => {
      clearTimeout(first)
      clearInterval(every)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])
  return hist
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => e && setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function useClock(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
