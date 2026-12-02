/**
 * Generated market data for showing the app without a hub (?demo). Nothing here is real.
 *
 * Each underlying walks a seeded path through the session; options are priced off it with Black-76
 * on a vol surface that has a put skew, a little smile, and a term structure in contango, so every
 * panel has something sensible to show. The demo clock starts at 13:40 IST of today's session and
 * runs in real time from there.
 */

import type { Candle, ChainReply, Feed, Quote, Status, TopicMessage, Underlying } from "./feed"
import { bs76 } from "./vol"

interface Spec {
  id: string
  name: string
  lot: number
  spot: number
  step: number
  vol: number
  carry: number
  weekday: number
}

const SPECS: Spec[] = [
  { id: "nse:nifty", name: "NIFTY", lot: 75, spot: 24860, step: 50, vol: 0.118, carry: 0.065, weekday: 2 },
  { id: "nse:banknifty", name: "BANKNIFTY", lot: 35, spot: 53640, step: 100, vol: 0.135, carry: 0.065, weekday: 2 },
  { id: "bse:sensex", name: "SENSEX", lot: 20, spot: 81920, step: 100, vol: 0.122, carry: 0.065, weekday: 4 },
  { id: "mcx:crudeoil", name: "CRUDEOIL", lot: 100, spot: 5420, step: 50, vol: 0.34, carry: 0.02, weekday: -1 },
]

const SESSION_MIN = 375
const DEMO_START_MIN = 265 // 13:40 IST on the NSE clock
const IST = 5.5 * 3600_000

const istDate = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10)
const sessionStart = (date: string, mcx: boolean) => Date.parse(`${date}T${mcx ? "09:00" : "09:15"}:00+05:30`)

function rng(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r())

function weekdaysBack(date: string, n: number): string {
  let ms = Date.parse(`${date}T12:00:00+05:30`)
  let left = n
  while (left > 0) {
    ms -= 86_400_000
    const d = new Date(ms + IST).getUTCDay()
    if (d !== 0 && d !== 6) left--
  }
  return istDate(ms)
}

function expiriesOf(s: Spec, today: string): string[] {
  const out: string[] = []
  let ms = Date.parse(`${today}T12:00:00+05:30`)
  if (s.weekday < 0) {
    // MCX crude: monthly, around the 17th.
    for (let m = 0; out.length < 4; m++) {
      const d = new Date(ms)
      const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 17))
      const ymd = e.toISOString().slice(0, 10)
      if (ymd >= today) out.push(ymd)
    }
    return out
  }
  while (out.length < 4) {
    if (new Date(ms + IST).getUTCDay() === s.weekday) out.push(istDate(ms))
    ms += 86_400_000
  }
  // Then two monthlies: the last such weekday of the next two months.
  const base = new Date(Date.parse(`${out.at(-1)}T12:00:00Z`))
  for (let m = 1; m <= 2; m++) {
    const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + m + 1, 0))
    while (last.getUTCDay() !== s.weekday) last.setUTCDate(last.getUTCDate() - 1)
    out.push(last.toISOString().slice(0, 10))
  }
  return [...new Set(out)].sort()
}

/** A seeded minute path of the session's closes. */
function path(s: Spec, date: string): number[] {
  const r = rng(`${s.id}|${date}`)
  const perMin = s.vol / Math.sqrt(252 * SESSION_MIN)
  const out: number[] = []
  let p = s.spot * (1 + (r() - 0.5) * 0.01)
  let drift = (r() - 0.5) * 0.08 * perMin
  for (let i = 0; i < SESSION_MIN; i++) {
    if (i % 60 === 0) drift = (r() - 0.5) * 0.08 * perMin
    p *= 1 + drift + perMin * gauss(r)
    out.push(p)
  }
  return out
}

export class DemoFeed implements Feed {
  private readonly today = istDate(Date.now())
  private readonly t0 = Date.now()
  private readonly live = new Map<string, number>()
  private readonly watchers = new Map<string, Set<() => void>>()
  private readonly topics = new Map<string, Set<(m: TopicMessage) => void>>()
  private readonly oiSeed = new Map<string, number>()
  private cache = new Map<string, Quote>()
  private readonly rand = rng("live")
  private futVolume = new Map<string, { vol: number; pv: number }>()

  constructor() {
    for (const s of SPECS) {
      const p = path(s, this.today)
      this.live.set(s.id, p[DEMO_START_MIN]!)
      // Today's futures volume and VWAP so far, so the live ATP continues the candles' VWAP.
      let vol = 0
      let pv = 0
      const r = rng(`vol|${s.id}`)
      for (let i = 0; i <= DEMO_START_MIN; i++) {
        const v = this.minuteVolume(i, r)
        vol += v
        pv += p[i]! * v
      }
      this.futVolume.set(s.id, { vol, pv })
    }
    setInterval(() => this.tick(), 700)
  }

  status = (): Status => "demo"
  onStatus = () => () => undefined

  /** The demo clock: today's session, from 13:40, in real time. */
  private now(s: Spec): number {
    return sessionStart(this.today, s.weekday < 0) + DEMO_START_MIN * 60_000 + (Date.now() - this.t0)
  }

  private spec(id: string): Spec {
    return SPECS.find((s) => id === s.id || id.startsWith(`${s.id}:`)) ?? SPECS[0]!
  }

  private years(s: Spec, expiry: string, at: number): number {
    const close = Date.parse(`${expiry}T${s.weekday < 0 ? "23:30" : "15:30"}:00+05:30`)
    return Math.max(close - at, 60_000) / (365 * 86_400_000)
  }

  private volAt(s: Spec, f: number, k: number, t: number, wobble = 0): number {
    // Contango: the front a little under the base vol, the back a little over it.
    const atm = s.vol * (0.9 + 0.2 * Math.sqrt(Math.min(t, 0.25) / 0.25)) * (1 + wobble)
    const m = Math.log(k / f) / (atm * Math.sqrt(t))
    return Math.max(atm * 0.45, atm * (1 - 0.1 * m + 0.03 * m * m))
  }

  private minuteVolume(i: number, r: () => number): number {
    // U-shaped intraday volume.
    const x = i / SESSION_MIN
    return Math.round((1800 + 9000 * ((x - 0.5) ** 2) * 4) * (0.6 + r() * 0.8))
  }

  private tick() {
    for (const s of SPECS) {
      const p = this.live.get(s.id)!
      const next = p * (1 + (s.vol / Math.sqrt(252 * SESSION_MIN * 85)) * gauss(this.rand))
      this.live.set(s.id, next)
      const fv = this.futVolume.get(s.id)!
      const v = Math.round(20 + this.rand() * 60)
      fv.vol += v
      fv.pv += next * v
    }
    this.cache = new Map()
    for (const set of this.watchers.values()) set.forEach((fn) => fn())
  }

  quote = (id: string): Quote | undefined => {
    const hit = this.cache.get(id)
    if (hit) return hit
    const s = this.spec(id)
    const spot = this.live.get(s.id)!
    const now = this.now(s)
    const parts = id.split(":")
    let q: Quote
    if (parts.length === 2) {
      q = { ltp: spot, volume: null, ts: now }
    } else if (parts[3] === "FUT") {
      const t = this.years(s, parts[2]!, now)
      const f = spot * Math.exp(s.carry * t)
      const fv = this.futVolume.get(s.id)!
      q = { ltp: f, volume: fv.vol, atp: (fv.pv / fv.vol) * Math.exp(s.carry * t), bid: f - 0.5, ask: f + 0.5, ts: now }
    } else {
      const expiry = parts[2]!
      const k = Number(parts[3])
      const call = parts[4] === "CE"
      const t = this.years(s, expiry, now)
      const f = spot * Math.exp(s.carry * t)
      const px = Math.max(0.05, bs76(f, k, t, this.volAt(s, f, k, t), call))
      const spread = Math.max(0.05, px * 0.004)
      const seedKey = `${id}`
      if (!this.oiSeed.has(seedKey)) this.oiSeed.set(seedKey, rng(seedKey)())
      const noise = this.oiSeed.get(seedKey)!
      const otm = call ? k >= f : k <= f
      const width = s.spot * 0.03
      const oi = Math.round((s.lot * 60_000 * Math.exp(-(((k - f) / width) ** 2)) * (otm ? 1.35 : 0.55) * (0.7 + noise * 0.6)) / s.lot) * s.lot
      q = { ltp: +px.toFixed(2), volume: null, bid: +(px - spread).toFixed(2), ask: +(px + spread).toFixed(2), oi, prevOi: Math.round(oi * (0.8 + noise * 0.35)), ts: now }
    }
    this.cache.set(id, q)
    return q
  }

  watch(id: string, fn: () => void): () => void {
    let set = this.watchers.get(id)
    if (!set) this.watchers.set(id, (set = new Set()))
    set.add(fn)
    queueMicrotask(fn)
    return () => void set!.delete(fn)
  }

  listen(topic: string, fn: (msg: TopicMessage) => void): () => void {
    const [, mkt, und, expiry] = topic.split(":")
    const s = this.spec(`${mkt}:${und}`)
    const start = sessionStart(this.today, s.weekday < 0)
    const p = path(s, this.today)
    // The strike is held until the spot is most of a step away, as the hub's straddle does.
    let held = Math.round(p[0]! / s.step) * s.step
    const bar = (minute: number, spot: number) => {
      const t = start + minute * 60_000
      const yrs = this.years(s, expiry!, t)
      const f = spot * Math.exp(s.carry * yrs)
      if (Math.abs(spot - held) > s.step * 0.75) held = Math.round(spot / s.step) * s.step
      const k = held
      const wob = 0.04 * Math.sin(minute / 47) + 0.02 * Math.sin(minute / 13)
      const sig = this.volAt(s, f, k, yrs, wob)
      const call = bs76(f, k, yrs, sig, true)
      const put = bs76(f, k, yrs, sig, false)
      return { t, spot, strike: k, atm: k, call, put, straddle: call + put, synth: f, vwap: null as number | null, iv: sig * 100, vix: null, rolled: false }
    }
    const bars: ReturnType<typeof bar>[] = []
    let sum = 0
    for (let m = 0; m <= DEMO_START_MIN; m++) {
      const b = bar(m, p[m]!)
      sum += b.straddle
      b.vwap = sum / (m + 1)
      bars.push(b)
    }
    let set = this.topics.get(topic)
    if (!set) this.topics.set(topic, (set = new Set()))
    set.add(fn)
    setTimeout(() => fn({ t: "straddle_snapshot", topic, backfill: "done", bars }), 120)
    const timer = setInterval(() => {
      const minute = Math.floor((this.now(s) - start) / 60_000)
      const b = bar(minute, this.live.get(s.id)!)
      const done = bars.filter((x) => x.t < b.t)
      b.vwap = (done.reduce((a, x) => a + x.straddle, 0) + b.straddle) / (done.length + 1)
      if (bars.at(-1)!.t < b.t) bars.push(b)
      else bars[bars.length - 1] = b
      fn({ t: "straddle", topic, n: bars.length - 1, bar: b })
    }, 1000)
    return () => {
      set!.delete(fn)
      clearInterval(timer)
    }
  }

  async universe(): Promise<Underlying[]> {
    return SPECS.map((s) => ({ id: s.id, name: s.name, lot: s.lot, expiries: expiriesOf(s, this.today) }))
  }

  async chain(underlying: string, expiry: string): Promise<ChainReply> {
    const s = this.spec(underlying)
    const centre = Math.round(s.spot / s.step) * s.step
    const strikes = []
    for (let i = -40; i <= 40; i++) {
      const k = centre + i * s.step
      strikes.push({ strike: k, call: `${s.id}:${expiry}:${k}:CE`, put: `${s.id}:${expiry}:${k}:PE` })
    }
    const fut = expiriesOf(s, this.today).at(-1)!
    return { reference: s.weekday < 0 ? `${s.id}:${fut}:FUT` : s.id, strikes }
  }

  async candles(id: string, _interval: string, _from: string, _to: string): Promise<Candle[]> {
    void _interval
    void _from
    void _to
    const s = this.spec(id)
    const fut = id.endsWith(":FUT")
    const mcx = s.weekday < 0
    const out: Candle[] = []
    for (const date of [weekdaysBack(this.today, 1), this.today]) {
      const p = path(s, date)
      const start = sessionStart(date, mcx)
      const last = date === this.today ? DEMO_START_MIN + Math.floor((Date.now() - this.t0) / 60_000) : SESSION_MIN - 1
      const r = rng(`vol|${s.id}`)
      const live = this.live.get(s.id)!
      for (let i = 0; i <= Math.min(last, SESSION_MIN - 1); i++) {
        const close = date === this.today && i === last ? live : p[i]!
        const open = i === 0 ? close * (1 - 0.0004) : p[i - 1]!
        const lift = fut ? Math.exp(s.carry * this.years(s, id.split(":")[2]!, this.now(s))) : 1
        const wig = Math.abs(close - open) * 0.6 + close * 0.00015
        out.push({
          time: (start + i * 60_000) / 1000,
          open: open * lift,
          high: (Math.max(open, close) + wig * r()) * lift,
          low: (Math.min(open, close) - wig * r()) * lift,
          close: close * lift,
          volume: fut ? this.minuteVolume(i, r) : 0,
        })
      }
    }
    return out
  }
}
