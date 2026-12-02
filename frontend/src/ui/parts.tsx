/** A tile: a small label, one headline figure in the serif, a line of context under it. */
export function Tile({ label, value, unit, sub, swatch, tone }: { label: string; value: string; unit?: string; sub?: React.ReactNode; swatch: string; tone?: string }) {
  return (
    <div className="tile" style={{ ["--swatch" as string]: swatch }}>
      <div className="label">{label}</div>
      <div className={`big ${tone ?? ""}`}>
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      <div className="sub">{sub ?? " "}</div>
    </div>
  )
}

/** A container: a 36px header strip (title, then legend and figures on the right) and a body. */
export function Card({ title, aside, className, children }: { title: React.ReactNode; aside?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={`card ${className ?? ""}`}>
      <header>
        <h2>{title}</h2>
        {aside ? <div className="aside">{aside}</div> : null}
      </header>
      <div className="body">{children}</div>
    </section>
  )
}

export function Key({ color, dashed, children }: { color: string; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="key">
      <i className={dashed ? "dashed" : undefined} style={{ color }} />
      {children}
    </span>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T | undefined; options: readonly { value: T; label: React.ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} title={o.title} className={o.value === value ? "on" : undefined} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
