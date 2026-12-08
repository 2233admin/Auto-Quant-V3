import { Checkbox, Chip } from '../components/ui'
import { translate, uiText, uiTemplate, useLanguage } from '../i18n'
import { utcDay, when } from '../format'
import { routeHref } from '../route'
import { Info } from '../components/Info'
import { MetricInfo } from '../components/MetricInfo'
import { primaryMetricId } from '../pages/compare/comparisonMetrics'
import { bi, metricEntry } from '../metrics/catalogue'
import { signedNumber, signRole } from '../design/signConvention'
import { RUN_EVIDENCE_INVALID, type RowDiagnostic } from '../api'
import { annualizationNote, partitionLabel, spreadTitle } from '../components/spreadBasis'
import type { Col } from './DataTable'
import { CompactSpark, compactCurveDrawable } from './LibraryCards'
import { roleWord } from './runRole'
import { RUN_LETTERS, runKey, type HistoryRun } from './runHistoryApi'

/** The row's diagnostic when Core marks its Run evidence invalid, else null. */
export const evidenceInvalid = (row: { diagnostic?: RowDiagnostic | null }) => (row.diagnostic?.code === RUN_EVIDENCE_INVALID ? row.diagnostic : null)

/** "Evidence invalid" with the failed check's cause code; the file or Run path is the hover title. */
export function EvidenceInvalidBadge({ diagnostic }: { diagnostic: RowDiagnostic }) {
  return <Chip size="xs" className="run-evidence-invalid" data-code={diagnostic.code} title={diagnostic.path}>
    {uiText('Evidence invalid')}{diagnostic.cause && <> · <code translate="no">{diagnostic.cause}</code></>}
  </Chip>
}

/** Primary metrics that are a signed P&L-like outcome. Counts, concentration and volatility have no profit or loss to colour. */
const SIGNED_METRICS = new Set(['validation_mean_ic', 'validation_net_sharpe', 'validation_mean_net_sharpe', 'worst_terminal_book_return'])
export const isSignedMetric = (metric: string) => SIGNED_METRICS.has(metric)
/** A failed, crashed or reverted Run has no headline outcome worth colouring: it shows its state word in grey. */
export const runFailed = (r: HistoryRun) => r.status !== 'succeeded' || /^(revert|crash|fail)/i.test(r.verdict)
export const runStateWord = (r: HistoryRun) => (r.verdict && r.verdict !== 'succeeded' ? r.verdict : r.status)

/** Sign of a Run's headline metric for the metric column and the row edge; a failed or unsigned Run has none. */
export function runSign(r: HistoryRun): 'positive' | 'negative' | 'neutral' {
  return runFailed(r) || !isSignedMetric(r.primaryMetric) ? 'neutral' : signRole(r.primaryValue)
}

/** Row edge marker: the sign colour of the headline metric, grey for a failed or reverted Run, nothing for an unsigned metric. */
export function runEdge(r: HistoryRun): 'positive' | 'negative' | 'muted' | undefined {
  if (runFailed(r)) return 'muted'
  const sign = runSign(r)
  return sign === 'neutral' ? undefined : sign
}

const durationText = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)} s`)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const NET_SHARPE_METRICS = new Set(['validation_net_sharpe', 'validation_mean_net_sharpe'])

export type RunFigures = { totalReturn: number | null; sharpe: number | null; maxDrawdown: number | null }
/**
 * The validation figures of one Run, as published: a Factor Run's long-short spread (total return, annualised Sharpe,
 * maximum drawdown), or a strategy Run's net headlines with its net Sharpe objective. Anything unpublished is null.
 */
export function runFigures(r: HistoryRun): RunFigures {
  const pick = (v: number | null | undefined) => (finite(v) ? v : null)
  if (r.objectKind === 'factor') {
    const s = r.validationSpread
    return { totalReturn: pick(s?.totalReturn), sharpe: pick(s?.annualizedSharpe), maxDrawdown: pick(s?.maximumDrawdown) }
  }
  const h = r.validationHeadlines
  // Core's separate Portfolio `sharpe` when published; older Cores only carry it as the net Sharpe objective.
  const sharpe = r.sharpe !== undefined ? r.sharpe : NET_SHARPE_METRICS.has(r.primaryMetric) ? r.primaryValue : null
  return { totalReturn: pick(h?.netTotalReturn), sharpe: pick(sharpe), maxDrawdown: pick(h?.maxDrawdown) }
}

/** The validation split window the figures come from, from the row or, for older Cores, its protocol. */
export function validationWindow(r: HistoryRun): { start: string | null; end: string | null } | null {
  const windows = r.splitWindows ?? (r.protocol?.splitWindows as HistoryRun['splitWindows'])
  const w = windows?.validation
  return w && (w.start || w.end) ? { start: w.start ?? null, end: w.end ?? null } : null
}
const windowText = (w: { start: string | null; end: string | null }) => `${w.start ? utcDay(w.start) : '—'} – ${w.end ? utcDay(w.end) : '—'}`

/** The day dividers supply the year; keep month, day and time legible even after sorting by a figure. */
const startedText = (iso: string) => when(iso).replace(/^\d{4}-(?=\d{2}-\d{2} \d{2}:\d{2}$)/, '')

/** Compact chart points a row may show: test points only with a visible audit. */
const runPoints = (r: HistoryRun) => (r.points ?? []).filter(p => p.split !== 'test' || r.testAuditVisible)

/** Selection state the pick column shows: no new pick once `full`, and why an unpicked Run is not on the reference A's baseline. */
export type PickState = { full?: boolean; basisNote?: (r: HistoryRun) => string | undefined }

/** The visible sentence (rendered with the selected Runs) that the blocked checkboxes point at. */
export const PICK_LIMIT_ID = 'run-pick-limit'
export const pickLimitText = (language: Parameters<typeof translate>[0]) => translate(language, 'Four Runs are selected; remove one to pick another.', '已选四次运行；移除一次才能再选。')

/** A click in the pick cell (letter, ≠ and its note) never opens the Run and so never drops the selection. */
const keepRowClosed = (e: { stopPropagation: () => void }) => e.stopPropagation()

function PickCell({ r, picked, toggle, full, basisNote }: { r: HistoryRun; picked: string[]; toggle: (key: string) => void } & PickState) {
  const language = useLanguage()
  const at = picked.indexOf(runKey(r))
  const blocked = at < 0 && !!full
  const note = at < 0 ? basisNote?.(r) : undefined
  return <>
    <Checkbox aria-label={uiTemplate('Select {0} for comparison', [r.id])} checked={at >= 0} disabled={blocked}
      aria-describedby={blocked ? PICK_LIMIT_ID : undefined} title={blocked ? pickLimitText(language) : undefined} onChange={() => toggle(runKey(r))} />
    {at >= 0 && <span className="run-pick-letter">{RUN_LETTERS[at]}</span>}
    {note && <span className="run-basis"><Info label={note} glyph="≠"><p>{note}</p></Info></span>}
  </>
}

const percentCell = (v: number | null, signed: boolean, title?: string) => v === null ? <span className="run-none" title={title}>—</span> : <span className="run-figure" data-sign={signed ? signRole(v) : undefined} title={title}>{signedNumber(v * 100, 2, '%')}</span>

/** A Factor row's spread name ("Validation Q5−Q1 spread") when Core names its groups; nothing otherwise. */
const spreadNote = (r: HistoryRun) => (r.objectKind === 'factor' && partitionLabel(r.validationSpread) ? spreadTitle(r.validationSpread) : undefined)
/** A Factor row's annualized Sharpe: its bars-per-year basis or Core's reason it is null, beside the spread name. */
const sharpeNote = (r: HistoryRun) => {
  if (r.objectKind !== 'factor') return undefined
  const parts = [spreadNote(r), annualizationNote(r.validationSpread?.annualization)].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}
/** Today's role of a Factor row's Run (baseline, leader or latest); an attempt's own role is never shown as today's. */
export const currentRole = (r: HistoryRun) => (r.roleScope === 'attempt' && r.currentRole ? r.currentRole : null)

/** The row's published annualized one-way turnover, or null. */
export const turnoverOf = (r: HistoryRun) => (typeof r.annualizedOneWayTurnover === 'number' && Number.isFinite(r.annualizedOneWayTurnover) ? r.annualizedOneWayTurnover : null)
/** Whether any row publishes a turnover; older Cores publish none and the column stays out. */
export const publishesTurnover = (rows: readonly HistoryRun[]) => rows.some(r => turnoverOf(r) !== null)

/** Columns the chooser adds; hidden by default, each still reachable from it. */
export const OPTIONAL_RUN_COLUMNS: readonly string[] = ['turnover', 'curve', 'ended', 'object', 'dataset', 'duration', 'run']

/**
 * The default puts the validation window, return, Sharpe, drawdown, status, verdict metric and start time side by side.
 * Across objects the Project names the row. Optional columns retain this same ordering when enabled.
 */
export function runColumns(picked: string[], toggle: (key: string) => void, pick: PickState = {}): Col<HistoryRun>[] {
  const figure = (r: HistoryRun) => runFigures(r)
  return [
    { id: 'pick', label: uiText('Select'), className: 'run-pick-cell', render: r => <span className="run-pick" onClick={keepRowClosed}><PickCell r={r} picked={picked} toggle={toggle} {...pick} /></span> },
    { id: 'project', label: uiText('Project'), rowHeader: true, sort: r => r.project.name, render: r => <span className="run-project" translate="no" title={r.project.name}>{r.project.name}</span> },
    { id: 'window', label: uiText('Window'), title: uiText('Validation window'), className: 'run-window-cell', sort: r => validationWindow(r)?.start ?? null, render: r => {
      const w = validationWindow(r)
      const title = w ? `${uiText('Validation window')}: ${w.start ?? '—'} – ${w.end ?? '—'} · ${r.id}` : r.id
      return <a className="run-window" href={routeHref({ view: 'run', id: r.project.id, run: r.id })} title={title}>{w ? <span className="mono">{windowText(w)}</span> : <span className="mono" translate="no">{r.id}</span>}</a>
    } },
    { id: 'return', label: uiText('Total return'), align: 'r', className: 'run-return-cell', sort: r => figure(r).totalReturn, render: r => percentCell(figure(r).totalReturn, !runFailed(r), spreadNote(r)) },
    { id: 'sharpe', label: uiText('Sharpe'), align: 'r', className: 'run-sharpe-cell', sort: r => figure(r).sharpe, render: r => { const v = figure(r).sharpe; const note = sharpeNote(r); return v === null ? <span className="run-none" title={note}>—</span> : <span className="run-figure" data-sign={runFailed(r) ? undefined : signRole(v)} title={note}>{signedNumber(v, 2)}</span> } },
    { id: 'drawdown', label: uiText('Max drawdown'), align: 'r', className: 'run-drawdown-cell', sort: r => figure(r).maxDrawdown, render: r => percentCell(figure(r).maxDrawdown, false, spreadNote(r)) },
    // Listed only while some row publishes a turnover (see `RunHistoryView`); a row without one shows a dash, a published zero stays zero.
    { id: 'turnover', label: uiText('Turnover / yr'), align: 'r', sort: r => turnoverOf(r), render: r => { const v = turnoverOf(r); return v === null ? <span className="run-none">—</span> : <span className="run-figure mono">{`${v.toFixed(1)}x`}</span> } },
    { id: 'status', label: uiText('Status'), className: 'run-status-cell', sort: r => runStateWord(r), render: r => { const invalid = evidenceInvalid(r); const role = currentRole(r); return <>
      <Chip size="xs" className="run-status" data-state={runFailed(r) ? 'failed' : 'ok'} title={r.status}>{uiText(runStateWord(r))}</Chip>
      {role && <> <Chip size="xs" className="run-role" data-role={role}>{roleWord(role)}</Chip></>}
      {invalid && <> <EvidenceInvalidBadge diagnostic={invalid} /></>}
    </> } },
    { id: 'metric', label: uiText('Validation metric'), align: 'r', className: 'run-metric-cell', sort: r => r.primaryValue, render: r => <span className="run-metric" title={bi(metricEntry(primaryMetricId(r.primaryMetric)).label)}>
      <span className="run-value" data-sign={runFailed(r) ? undefined : isSignedMetric(r.primaryMetric) ? runSign(r) : undefined}>{r.primaryValue == null ? '—' : isSignedMetric(r.primaryMetric) ? signedNumber(r.primaryValue, 4) : r.primaryValue.toFixed(4)}</span> <MetricInfo id={primaryMetricId(r.primaryMetric)} align="end" />
    </span> },
    { id: 'curve', label: uiText('Curve'), className: 'run-curve', render: r => compactCurveDrawable(r.curveKind, runPoints(r)) ? <CompactSpark kind={r.curveKind} points={runPoints(r)} partition={r} /> : <span className="run-none">—</span> },
    { id: 'started', label: uiText('Started (UTC)'), className: 'run-started-cell', sort: r => r.startedAt, render: r => <span className="mono small" title={r.startedAt}>{startedText(r.startedAt)}</span> },
    // Listed only while some row publishes `endedAt` (see `RunHistoryView`).
    { id: 'ended', label: uiText('Ended (UTC)'), sort: r => r.endedAt ?? null, render: r => <span className="mono small" title={r.endedAt ?? undefined}>{when(r.endedAt)}</span> },
    { id: 'object', label: uiText('Object kind'), sort: r => r.objectKind, render: r => <span title={uiText(r.lane)}>{uiText(r.objectKind)}</span> },
    { id: 'dataset', label: uiText('Dataset'), sort: r => r.datasetId, render: r => <span className="run-dataset small" title={r.datasetId}><span className="mono" translate="no">{r.datasetId}</span>{r.baseInterval && <span className="run-interval"> · {uiTemplate('Base interval {0}', [r.baseInterval])}</span>}</span> },
    { id: 'duration', label: uiText('Duration'), align: 'r', sort: r => r.durationMs, render: r => <span className="mono small">{durationText(r.durationMs)}</span> },
    { id: 'run', label: uiText('Run id'), className: 'run-id', sort: r => r.id, render: r => <a href={routeHref({ view: 'run', id: r.project.id, run: r.id })} className="mono" title={`${r.id}\n${r.studyId}\n${r.sourceHash}`}>{r.id}</a> },
  ]
}
