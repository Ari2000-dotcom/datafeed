const two = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 })
export const MINUS = "−"

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v)

export const f2 = (v: number | null | undefined) => (ok(v) ? two.format(v).replace("-", MINUS) : "–")
export const f0 = (v: number | null | undefined) => (ok(v) ? whole.format(v).replace("-", MINUS) : "–")
export const fd = (v: number | null | undefined, d: number) => (ok(v) ? v.toFixed(d).replace("-", MINUS) : "–")
export const signed = (v: number | null | undefined, d = 2) => (ok(v) ? `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(d)}` : "–")
/** A vol stored as a fraction (0.1234) shown in percent (12.34). */
export const volPct = (v: number | null | undefined, d = 2) => (ok(v) ? (v * 100).toFixed(d) : "–")
export const tone = (v: number | null | undefined) => (!ok(v) || v === 0 ? "" : v > 0 ? "up" : "down")

export function lakh(v: number | null | undefined): string {
  if (!ok(v)) return "–"
  const a = Math.abs(v)
  const s = a >= 1e7 ? `${(a / 1e7).toFixed(2)}Cr` : a >= 1e5 ? `${(a / 1e5).toFixed(1)}L` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : whole.format(a)
  return v < 0 ? MINUS + s : s
}

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false })
const clockS = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
export const hhmm = (ms: number) => clock.format(ms)
export const hhmmss = (ms: number) => clockS.format(ms)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** 2026-12-09 → "9 Dec" */
export const shortDate = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`
