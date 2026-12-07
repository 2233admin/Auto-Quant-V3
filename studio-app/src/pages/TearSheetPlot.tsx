/**
 * Neutral, signed axes and line patterns; drawing only, never computes research metrics.
 * `baseline` is the level every value is read against (0, or 1 for a ratio of indices): the axis always includes it.
 * `edges` turns the bars into a histogram: one label per bar boundary (one more than `labels`), thinned to what fits.
 */
export function TearSheetPlot({ width, height, series, labels, bars = false, percent = false, baseline = 0, edges, format: formatValue }: {
  width: number; height: number; series: { name: string; values: (number | null)[] }[]
  labels: string[]; bars?: boolean; percent?: boolean; baseline?: number; edges?: string[]; format?: (v: number) => string
}) {
  const left = 58, top = 12, w = Math.max(1, width - left - 18), h = Math.max(1, height - 48)
  const numbers = series.flatMap(s => s.values.filter((v): v is number => v !== null))
  const low = Math.min(baseline, ...numbers), high = Math.max(baseline + 0.000001, ...numbers)
  const slot = w / Math.max(1, labels.length)
  const x = (i: number) => left + (i + 0.5) * slot
  const y = (v: number) => top + h * (high - v) / (high - low)
  const format = formatValue ?? ((v: number) => percent ? `${(v * 100).toFixed(2)}%` : v.toFixed(3))
  const share = edges ? 0.92 : 0.44
  // Boundary labels: the widest step that keeps the centre boundary (zero of a symmetric range) and fits about 46px each.
  const half = labels.length / 2
  const step = [1, 2, 5, 10].find(s => Number.isInteger(half / s) && s * slot >= 46) ?? labels.length
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={series.map(s => s.name).join(', ')}>
    {[low, (high + low) / 2, high].map((v, i) => <g key={i}>
      <line x1={left} x2={left + w} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
      <text x={left - 6} y={y(v) + 4} textAnchor="end" fill="var(--muted)" fontSize={11}>{format(v)}</text>
    </g>)}
    {baseline !== 0 && <line x1={left} x2={left + w} y1={y(baseline)} y2={y(baseline)} stroke="var(--muted)" strokeDasharray="2 3" />}
    {series.map((s, j) => <g key={s.name} stroke="var(--text)" fill="var(--text)" opacity={0.4 + 0.6 * (j + 1) / series.length}>
      {bars ? s.values.map((v, i) => v === null ? null : <g key={i}>
        <rect x={x(i) - slot * share / 2} y={Math.min(y(baseline), y(v))} width={slot * share} height={Math.max(1, Math.abs(y(v) - y(baseline)))} />
        <title>{`${labels[i]}: ${format(v)}`}</title>
      </g>) : <path fill="none" strokeWidth={1.6} strokeDasharray={j === 0 ? undefined : `${j + 2} ${j + 1}`} d={s.values.map((v, i, values) => v === null ? '' : `${i === 0 || values[i - 1] === null ? 'M' : 'L'}${x(i)},${y(v)}`).join(' ')} />}
    </g>)}
    {edges
      ? edges.map((edge, i) => i % step === 0 ? <text key={i} x={left + i * slot} y={top + h + 20} textAnchor={i === 0 ? 'start' : i === edges.length - 1 ? 'end' : 'middle'} fill="var(--muted)" fontSize={11}>{edge}</text> : null)
      : labels.map((label, i) => bars || i === 0 || i === labels.length - 1 ? <text key={i} x={x(i)} y={top + h + 20} textAnchor={bars ? 'middle' : i === 0 ? 'start' : 'end'} fill="var(--muted)" fontSize={11}>{label}</text> : null)}
  </svg>
}
