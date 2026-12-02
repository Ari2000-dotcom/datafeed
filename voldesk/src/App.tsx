import { useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { G } from "./charts/kit"
import { PriceChart } from "./charts/price"
import { StraddleChart } from "./charts/straddle"
import { RrChart, SkewChart, TermChart } from "./charts/vol-charts"
import { feed, isDemo, type Underlying } from "./feed"
import { f0, f2, hhmmss, shortDate, signed, tone, volPct } from "./fmt"
import { daysTo, istDate, nearestIndex, useChain, useClock, usePriceDay, useQuote, useRrHistory, useStatus, useStraddle, useSurface, useTerm, useUniverse } from "./hooks"
import { ChainTable, chainStats } from "./ui/chain"
import { Card, Key, Segmented, Tile } from "./ui/parts"

/** Strikes either side of the money in the chain and smile. */
const WING = 14
const TERM_EXPIRIES = 6
const FEATURED = ["nse:nifty", "nse:banknifty", "nse:finnifty", "bse:sensex", "nse:midcpnifty", "mcx:crudeoil", "mcx:naturalgas"]

// --- where we are: #/<underlying>/<expiry> -------------------------------------------------------

function readHash() {
  const [, u, e] = location.hash.replace(/^#/, "").split("/")
  return { u: u ? decodeURIComponent(u) : undefined, e: e || undefined }
}
const subscribeHash = (fn: () => void) => {
  window.addEventListener("hashchange", fn)
  return () => window.removeEventListener("hashchange", fn)
}
let lastHash = ""
let lastRoute = readHash()
function useRoute() {
  return useSyncExternalStore(subscribeHash, () => {
    if (location.hash !== lastHash) {
      lastHash = location.hash
      lastRoute = readHash()
    }
    return lastRoute
  })
}
const go = (u: string, e?: string) => (location.hash = `#/${encodeURIComponent(u)}${e ? `/${e}` : ""}`)

/** The near-month future (it has volume, so a real VWAP): the last listed expiry of the first month still to come. */
function futureOf(u: Underlying | undefined, reference: string | null): string | null {
  if (!u) return null
  if (u.id.startsWith("mcx:")) return reference
  const today = istDate(Date.now())
  const byMonth = new Map<string, string>()
  for (const e of u.expiries) if (!byMonth.has(e.slice(0, 7)) || e > byMonth.get(e.slice(0, 7))!) byMonth.set(e.slice(0, 7), e)
  const next = [...byMonth.values()].sort().find((e) => e >= today)
  return next ? `${u.id}:${next}:FUT` : null
}

/** The previous session's close of an instrument, from the hub's 5-minute history. */
function usePrevClose(id: string | null): number | null {
  const [v, setV] = useState<{ id: string; close: number | null } | null>(null)
  useEffect(() => {
    if (!id) return
    let off = false
    const now = Date.now()
    feed.candles(id, "5m", istDate(now - 7 * 86_400_000), istDate(now)).then(
      (c) => {
        const today = istDate(now)
        const before = c.filter((x) => istDate(x.time * 1000) < today)
        if (!off) setV({ id, close: before.at(-1)?.close ?? null })
      },
      () => !off && setV({ id, close: null }),
    )
    return () => {
      off = true
    }
  }, [id])
  return v && v.id === id ? v.close : null
}

export function App() {
  const status = useStatus()
  const now = useClock()
  const universe = useUniverse()
  const route = useRoute()
  const u = universe.find((x) => x.id === (route.u ?? "nse:nifty")) ?? universe.find((x) => x.id === "nse:nifty") ?? universe[0]
  const today = istDate(now)
  const expiries = useMemo(() => (u?.expiries ?? []).filter((e) => e >= today), [u, today])
  const expiry = route.e && expiries.includes(route.e) ? route.e : expiries[0]
  const mcx = u?.id.startsWith("mcx:") ?? false

  const chain = useChain(u?.id, expiry)
  const reference = u ? (mcx ? chain.reference : u.id) : null
  const spotQ = useQuote(reference)
  const spot = spotQ?.ltp
  const prevClose = usePrevClose(reference)

  const centre = nearestIndex(chain.strikes, spot)
  const legs = useMemo(() => (chain.strikes && centre !== null ? chain.strikes.slice(Math.max(0, centre - WING), centre + WING + 1) : []), [chain.strikes, centre])
  const surface = useSurface(legs, spot, expiry, mcx)
  const stats = chainStats(surface)

  const term = useTerm(u, useMemo(() => expiries.slice(0, TERM_EXPIRIES), [expiries]), spot)
  const termIv = term.filter((p) => p.iv !== null)
  const slope = termIv.length >= 2 ? (termIv[1]!.iv! - termIv[0]!.iv!) * 100 : null

  const straddle = useStraddle(u?.id, expiry)
  const open = straddle[0]
  const futId = futureOf(u, reference)
  const futQ = useQuote(futId)
  const priceDay = usePriceDay(useMemo(() => [futId, reference], [futId, reference]))
  const priceQ = useQuote(priceDay?.id)
  const rrHist = useRrHistory(`${u?.id}|${expiry}`, surface)

  const featured = universe.filter((x) => FEATURED.includes(x.id)).sort((a, b) => FEATURED.indexOf(a.id) - FEATURED.indexOf(b.id))
  const others = universe.filter((x) => !FEATURED.includes(x.id))
  const name = u?.name ?? "—"
  const chg = spot !== undefined && prevClose !== null ? spot - prevClose : null
  const priceIsFut = priceDay !== null && priceDay.id === futId && futId !== reference

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="mark" aria-hidden>
            σ
          </span>
          <span className="word">Vol desk</span>
        </div>
        <Segmented label="Underlying" value={u?.id} options={featured.map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => go(id)} />
        {others.length ? (
          <select className="more" value={others.some((x) => x.id === u?.id) ? u!.id : ""} onChange={(e) => e.target.value && go(e.target.value)} aria-label="More underlyings">
            <option value="">More…</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        ) : null}
        <span className="spacer" />
        {isDemo ? <span className="badge demo">Demo data</span> : null}
        <span className={`conn ${status}`}>{status === "open" ? "Live" : status === "demo" ? "Simulated" : status === "connecting" ? "Connecting" : "Reconnecting"}</span>
        <span className="clock num">{hhmmss(now)} IST</span>
      </header>

      <nav className="expiries" aria-label="Expiry">
        <span className="label">Expiry</span>
        <Segmented
          label="Expiry"
          value={expiry}
          options={expiries.slice(0, 10).map((e) => ({ value: e, label: <>{shortDate(e)} <small>{daysTo(e)}d</small></>, title: e }))}
          onChange={(e) => u && go(u.id, e)}
        />
      </nav>

      {!u ? (
        <main className="waiting">{status === "open" || status === "demo" ? "Loading markets…" : "Connecting to the MarketHub feed… (open with ?demo to run on generated data)"}</main>
      ) : (
        <main className="grid">
          <div className="tiles">
            <Tile label={mcx ? `${name} future` : `${name} spot`} value={f2(spot)} swatch="#3794ff" tone={tone(chg)} sub={chg === null ? "vs prev close –" : <span className={tone(chg)}>{`${signed(chg)}  ${signed((chg / prevClose!) * 100)}%`}</span>} />
            <Tile label="Future" value={f2(futQ?.ltp)} swatch={G.blue} sub={futQ && spot !== undefined ? `basis ${signed(futQ.ltp - spot)}` : "–"} />
            <Tile label="ATM IV" value={volPct(surface?.atmIv)} unit="%" swatch={G.purple} sub={open?.iv != null && surface?.atmIv != null ? `${signed(surface.atmIv * 100 - open.iv)} since open` : `K ${f0(surface?.atmStrike)}`} />
            <Tile
              label="ATM straddle"
              value={f2(surface?.straddle)}
              swatch={G.pink}
              sub={surface?.straddle != null && spot ? `±${((surface.straddle / spot) * 100).toFixed(2)}% priced${open ? ` · open ${f0(open.straddle)}` : ""}` : "–"}
            />
            <Tile label="25Δ risk reversal" value={signed(surface?.rr25)} unit="vol" swatch={G.orange} tone={tone(surface?.rr25)} sub="call − put" />
            <Tile label="25Δ butterfly" value={signed(surface?.bf25)} unit="vol" swatch={G.yellow} sub="wings − ATM" />
            <Tile label="Term slope" value={signed(slope)} unit="vol" swatch={G.cyan} tone={tone(slope)} sub={slope === null ? "next − front" : slope >= 0 ? "contango" : "inverted"} />
            <Tile label="PCR · max pain" value={stats.pcr === null ? "–" : stats.pcr.toFixed(2)} swatch={G.green} sub={stats.maxPain === null ? "–" : `max pain ${f0(stats.maxPain)}`} />
          </div>

          <Card
            className="c-straddle"
            title={
              <>
                ATM straddle <span className="dim">· {expiry ? shortDate(expiry) : ""}</span>
              </>
            }
            aside={
              <>
                <Key color={G.pink}>Straddle</Key>
                <Key color={G.yellow} dashed>
                  VWAP
                </Key>
                <Key color={G.purple}>IV</Key>
              </>
            }
          >
            <StraddleChart bars={straddle} underlyingId={u.id} />
          </Card>

          <Card
            className="c-chain"
            title="Option chain"
            aside={
              <>
                <span className="num">F {f2(surface?.forward)}</span>
                <span className="num">{legs.length} strikes</span>
              </>
            }
          >
            {chain.error ? <div className="empty">{chain.error}</div> : <ChainTable surface={surface} fallback={legs} />}
          </Card>

          <Card
            className="c-price"
            title={
              <>
                Price <span className="dim">· {priceIsFut ? `${name} future` : name} · 5m</span>
              </>
            }
            aside={
              <>
                <Key color={G.yellow}>VWAP</Key>
                <Key color={G.cyan} dashed>
                  Prev close
                </Key>
              </>
            }
          >
            <PriceChart day={priceDay} live={priceQ} underlyingId={u.id} />
            {priceDay && !priceDay.hasVolume ? <div className="note">No volume on this instrument, so no VWAP.</div> : null}
          </Card>

          <Card className="c-rr" title="25Δ risk reversal" aside={<Key color={G.orange}>RR</Key>}>
            <div className="rr">
              <div className="rr-head">
                <div className={`big ${tone(surface?.rr25)}`}>
                  {signed(surface?.rr25)}
                  <small>vol</small>
                </div>
                <p>
                  {surface?.rr25 == null
                    ? "Waiting for both 25-delta wings to price."
                    : surface.rr25 < -0.05
                      ? `Puts over calls by ${Math.abs(surface.rr25).toFixed(2)} vol: downside protection is bid.`
                      : surface.rr25 > 0.05
                        ? `Calls over puts by ${surface.rr25.toFixed(2)} vol: upside is in demand.`
                        : "The wings are priced alike: no lean."}
                </p>
              </div>
              <div className="wings">
                <div>
                  <span className="label" style={{ color: G.red }}>
                    25Δ put
                  </span>
                  <b>{volPct(surface?.put25?.iv)}%</b>
                  <small>K {f0(surface?.put25?.strike)}</small>
                </div>
                <div>
                  <span className="label" style={{ color: G.purple }}>
                    ATM
                  </span>
                  <b>{volPct(surface?.atmIv)}%</b>
                  <small>K {f0(surface?.atmStrike)}</small>
                </div>
                <div>
                  <span className="label" style={{ color: G.blue }}>
                    25Δ call
                  </span>
                  <b>{volPct(surface?.call25?.iv)}%</b>
                  <small>K {f0(surface?.call25?.strike)}</small>
                </div>
              </div>
              <div className="rr-chart">
                <RrChart hist={rrHist} />
              </div>
            </div>
          </Card>

          <Card className="c-term" title="IV term structure" aside={<Key color={G.cyan}>ATM IV by expiry</Key>}>
            <TermChart points={term} current={expiry} onPick={(e) => go(u.id, e)} />
          </Card>

          <Card
            className="c-skew"
            title={
              <>
                IV skew <span className="dim">· {expiry ? shortDate(expiry) : ""}</span>
              </>
            }
            aside={
              <>
                <Key color={G.purple}>Smile</Key>
                <Key color={G.blue}>Call</Key>
                <Key color={G.red}>Put</Key>
              </>
            }
          >
            <SkewChart surface={surface} />
          </Card>
        </main>
      )}
    </div>
  )
}
