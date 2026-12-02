/**
 * The app's one connection to market data, behind a small interface so the same screens run on the
 * MarketHub hub (live) or on generated data (open the page with ?demo).
 *
 * Hub protocol (hub/src/api.rs): one WebSocket at /ws, JSON both ways.
 *   → {"op":"universe","req":"r1"}                         ← {"t":"universe","req":"r1","results":[...]}
 *   → {"op":"chain","req":"r2","underlying","expiry"}      ← {"t":"chain","req":"r2","reference","strikes":[...]}
 *   → {"op":"sub","topics":["quote:<id>","straddle:<u>:<expiry>"]}
 *   ← {"t":"q","topic":"quote:<id>","ltp","v","bid","ask","oi","poi","atp","pc","ts"}
 *   ← {"t":"straddle_snapshot","topic","bars":[...]}   {"t":"straddle","topic","n","bar","prev"}
 * History: GET /history?id=&interval=&from=&to=  → {"pieces":[{"candles":[[t,o,h,l,c,v],...]}]}
 */

export type Status = "connecting" | "open" | "reconnecting" | "demo"

export interface Quote {
  ltp: number
  volume: number | null
  bid?: number
  ask?: number
  oi?: number
  prevOi?: number
  /** The exchange's average traded price (VWAP) for the day, on futures and options. */
  atp?: number
  ts: number
}

export interface Candle {
  /** UTC seconds. */
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface Underlying {
  id: string
  name: string
  expiries: string[]
  lot: number
}

export interface ChainLeg {
  strike: number
  call: string
  put: string
}

export interface ChainReply {
  reference: string | null
  strikes: ChainLeg[]
}

/** One minute of the ATM straddle, as the hub builds it. `iv` is in percent. */
export interface StraddleBar {
  t: number
  spot: number
  strike: number
  call: number
  put: number
  straddle: number
  synth: number
  vwap: number | null
  iv: number | null
}

export type TopicMessage = { t: string; topic?: string; [k: string]: unknown }

export interface Feed {
  status(): Status
  onStatus(fn: () => void): () => void
  quote(id: string): Quote | undefined
  /** Live quotes of `id` while subscribed; `fn` runs on each update. */
  watch(id: string, fn: () => void): () => void
  /** A non-quote topic (a straddle): every message for it. */
  listen(topic: string, fn: (msg: TopicMessage) => void): () => void
  universe(): Promise<Underlying[]>
  chain(underlying: string, expiry: string): Promise<ChainReply>
  candles(id: string, interval: string, from: string, to: string): Promise<Candle[]>
}

// --- the hub ------------------------------------------------------------------------------------

const QUOTE = "quote:"

class HubFeed implements Feed {
  private ws: WebSocket | null = null
  private state: Status = "connecting"
  private attempt = 0
  private nextReq = 1
  private readonly statusFns = new Set<() => void>()
  private readonly pending = new Map<string, { want: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly quotes = new Map<string, Quote>()
  private readonly watchers = new Map<string, Set<() => void>>()
  private readonly feeds = new Map<string, Set<(m: TopicMessage) => void>>()
  private readonly url: string

  constructor(url: string) {
    this.url = url
    this.open()
  }

  status = () => this.state
  onStatus = (fn: () => void) => {
    this.statusFns.add(fn)
    return () => void this.statusFns.delete(fn)
  }
  quote = (id: string) => this.quotes.get(id)

  watch(id: string, fn: () => void): () => void {
    let set = this.watchers.get(id)
    if (!set) {
      set = new Set()
      this.watchers.set(id, set)
      this.send({ op: "sub", topics: [QUOTE + id] })
    }
    set.add(fn)
    return () => {
      const s = this.watchers.get(id)
      if (!s) return
      s.delete(fn)
      if (s.size > 0) return
      this.watchers.delete(id)
      this.quotes.delete(id)
      this.send({ op: "unsub", topics: [QUOTE + id] })
    }
  }

  listen(topic: string, fn: (msg: TopicMessage) => void): () => void {
    let set = this.feeds.get(topic)
    if (!set) {
      set = new Set()
      this.feeds.set(topic, set)
      this.send({ op: "sub", topics: [topic] })
    } else {
      // A second listener needs the snapshot too: re-subscribing makes the hub send it again.
      this.send({ op: "unsub", topics: [topic] })
      this.send({ op: "sub", topics: [topic] })
    }
    set.add(fn)
    return () => {
      const s = this.feeds.get(topic)
      if (!s) return
      s.delete(fn)
      if (s.size > 0) return
      this.feeds.delete(topic)
      this.send({ op: "unsub", topics: [topic] })
    }
  }

  universe = () => this.request<{ results: Underlying[] }>({ op: "universe" }, "universe").then((r) => r.results)
  chain = (underlying: string, expiry: string) => this.request<ChainReply>({ op: "chain", underlying, expiry }, "chain")

  async candles(id: string, interval: string, from: string, to: string): Promise<Candle[]> {
    const q = new URLSearchParams({ id, interval, from, to })
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(`/history?${q}`)
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
        continue
      }
      if (!res.ok) throw new Error(`history ${res.status}`)
      const body = (await res.json()) as { pieces?: { candles?: number[][] }[] }
      const out: Candle[] = []
      for (const p of body.pieces ?? [])
        for (const c of p.candles ?? []) out.push({ time: c[0]!, open: c[1]!, high: c[2]!, low: c[3]!, close: c[4]!, volume: c[5] ?? 0 })
      return out.sort((a, b) => a.time - b.time)
    }
    throw new Error("history busy")
  }

  private request<T>(op: Record<string, unknown>, want: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.state !== "open") return reject(new Error("not connected"))
      const req = `v${this.nextReq++}`
      const timer = setTimeout(() => {
        this.pending.delete(req)
        reject(new Error("timed out"))
      }, 30_000)
      this.pending.set(req, { want, resolve: resolve as (v: unknown) => void, reject, timer })
      this.send({ ...op, req })
    })
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  private setState(s: Status) {
    this.state = s
    this.statusFns.forEach((fn) => fn())
  }

  private open() {
    this.setState(this.attempt === 0 ? "connecting" : "reconnecting")
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onopen = () => {
      this.attempt = 0
      this.setState("open")
      const topics = [...[...this.watchers.keys()].map((id) => QUOTE + id), ...this.feeds.keys()]
      if (topics.length) this.send({ op: "sub", topics })
    }
    ws.onmessage = (e) => this.receive(String(e.data))
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      for (const [req, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new Error("connection lost"))
        this.pending.delete(req)
      }
      this.attempt += 1
      this.setState("reconnecting")
      setTimeout(() => this.open(), 400 + Math.random() * Math.min(8000, 1000 * 2 ** this.attempt))
    }
  }

  private receive(data: string) {
    let m: Record<string, unknown>
    try {
      m = JSON.parse(data)
    } catch {
      return
    }
    if (typeof m.req === "string") {
      const p = this.pending.get(m.req)
      if (p && (m.t === p.want || m.t === "err")) {
        clearTimeout(p.timer)
        this.pending.delete(m.req)
        if (m.t === "err") p.reject(new Error(String(m.error ?? "refused")))
        else p.resolve(m)
        return
      }
    }
    const topic = m.topic
    if (typeof topic !== "string") return
    if (m.t === "q" && topic.startsWith(QUOTE) && typeof m.ltp === "number") {
      const id = topic.slice(QUOTE.length)
      const n = (k: string) => (typeof m[k] === "number" ? (m[k] as number) : undefined)
      this.quotes.set(id, { ltp: m.ltp, volume: n("v") ?? null, bid: n("bid"), ask: n("ask"), oi: n("oi"), prevOi: n("poi"), atp: n("atp"), ts: n("ts") ?? Date.now() })
      this.watchers.get(id)?.forEach((fn) => fn())
    } else {
      this.feeds.get(topic)?.forEach((fn) => fn(m as TopicMessage))
    }
  }
}

// --- which one ----------------------------------------------------------------------------------

import { DemoFeed } from "./demo"

export const isDemo = new URLSearchParams(location.search).has("demo")

export const feed: Feed = isDemo ? new DemoFeed() : new HubFeed(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`)
