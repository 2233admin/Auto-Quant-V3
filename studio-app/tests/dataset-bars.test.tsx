import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, SessionSnapshot, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { setLanguage } from '../src/i18n'
import { AnalysisParameters } from '../src/pages/AnalysisParameters'
import { FactorEvidenceSections } from '../src/pages/Factor'
import { defaultAnalysis } from '../src/pages/ideaEditor'
import { intakeWindow } from '../src/pages/intake/DataIntake'
import { studyParamRows } from '../src/pages/StudyParams'
import { StrategyPage } from '../src/pages/strategy/Strategy'
import { BarsView, DatasetBarsPanel } from '../src/pages/chart/DatasetBarsPanel'
import { drawPrice, layoutChart, readPalette } from '../src/pages/chart/drawPrice'
import {
  barsChart, barsLoader, barsProbeUrl, barsTabShown, bucketChoices, cachedBars, datasetBarsUrl, readBarsLoad,
  type BarRow, type BarsLoad, type DatasetBars,
} from '../src/pages/chart/datasetBars'
import { tearStudy } from './tearSheetFixture'

const SRC = resolve(process.cwd(), 'studio-app/src')
const source = (file: string) => readFileSync(resolve(SRC, file), 'utf8')
const HOUR = 3_600_000

function payload(asset = 'ALPHA', n = 30, extra: Partial<DatasetBars> = {}): DatasetBars {
  const t0 = Date.UTC(2024, 2, 1, 14, 0)
  const bars = Array.from({ length: n }, (_, i): BarRow => {
    const close = 100 + i * 0.5 + (asset === 'BRAVO' ? 50 : 0)
    return [new Date(t0 + i * HOUR).toISOString(), close - 0.25, close + 1, close - 1, close, i % 7 === 3 ? null : 1000 + i]
  })
  return {
    schemaVersion: 1, kind: 'autoquant-studio-dataset-bars',
    dataset: { id: 'crypto-1h', interval: '1h', clock: 'utc-24x7', assetClass: 'crypto', venue: 'BINANCE' },
    asset, bucket: 1, from: bars[0][0], to: bars[n - 1][0], columns: ['closeTime', 'open', 'high', 'low', 'close', 'volume'], bars,
    truncated: null, assets: ['ALPHA', 'BRAVO'],
    splits: [{ name: 'train', from: bars[0][0], to: bars[19][0] }, { name: 'validation', from: bars[20][0], to: bars[n - 1][0] }],
    ...extra,
  }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
/** Answer every fetch from `reply`; record the URLs asked. */
function serve(t: TestContext, reply: (url: string, init?: RequestInit) => Response | Promise<Response>): string[] {
  const calls: string[] = []
  const previous = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => { calls.push(String(input)); return reply(String(input), init) }) as typeof fetch
  t.after(() => { globalThis.fetch = previous })
  return calls
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }

/** Renders with the hash and the window shape the pages read during render. */
function page(hash: string, node: ReactNode): string {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash, search: '', port: '', pathname: '/' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout } })
  try { return renderToStaticMarkup(<ActionsProvider workspace={{ projects: [] } as unknown as WorkspaceSummary} routeKey="bars" go={() => {}} refresh={() => {}}>{node}</ActionsProvider>) }
  finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window') }
}

const STUDY = 'ohlcv-portfolio-quality'
const R1 = 'run-20261201T010000000000Z-111111111111'
const desk = (id: string) => ({
  id, name: 'Desk', description: 'Q', intake: {},
  studies: [{ id: STUDY, name: 'P', description: '', subjectKind: 'factor', primaryMetric: 'validation_net_sharpe', direction: 'maximize' }],
  runs: [{ id: R1, status: 'succeeded', studyId: STUDY, subject: { kind: 'factor', name: 'f' }, primaryMetric: 'validation_net_sharpe', primaryValue: 1.3, startedAt: '2026-12-01T01:00:00+00:00', summary: '' }],
  sessions: [] as SessionSnapshot[],
  portfolioExplorer: { run: { id: R1 }, parameterNeighborhood: { available: false } },
  library: { factors: [], strategies: [{ state: 'Backtested', studyId: STUDY, updatedAt: null, points: [] }] },
}) as unknown as ProjectSnapshot

const rank = { meanRankIc: 0.12, meanPearsonIc: 0.11, hacTStatistic: 2.5, hacNormalPValue: 0.01, rankHitRate: 0.6, rankIcir: 0.5, rankIcStandardDeviation: 0.2, observations: 30, minimumObservations: 20, sufficient: true }
function study(): FactorDiagnostics {
  return {
    run: { id: 'run-one', studyId: 'ohlcv-factor-quality' },
    dataset: { id: 'daily-us', version: '3', universe: ['A', 'B', 'C', 'D', 'E', 'F'], timeRange: { start: '2024-01-01T00:00:00Z', end: '2024-12-31T00:00:00Z' }, baseInterval: '1d' },
    protocol: { primaryHorizon: 1, horizons: [5, 1, 20], testRole: 'sealed', selectionSplit: 'validation', testEntersSelection: false, semantics: {}, splits: { method: 'dataset-fixed-chronological-60-20-20', candidateDependent: false, targetCrossesBoundary: false, splits: { train: { start: '2024-01-01', end: '2024-07-31', rows: 150, role: 'train' }, validation: { start: '2024-08-01', end: '2024-10-31', rows: 60, role: 'selection' }, test: { start: '2099-11-01', end: '2099-12-31', rows: 60, role: 'test' } }, horizons: {} } },
    summary: { validation: rank },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D'] },
    factorQualification: { available: true, diagnosis: { stage: 'decision-signal-positive', explanation: 'Development diagnosis.' }, claim: { claim: 'decision-signal', outcome: 'forward-return' } },
    quantileEvidence: { status: 'available' }, quantileSummary: [], icPath: { totalRows: 0, sampledRows: 0, sampling: 'none', points: [] },
    inputAvailability: { available: false }, horizonProfile: [{ horizon: 1, train: rank, validation: rank }],
    tearSheet: tearStudy().tearSheet, warning: '',
  } as unknown as FactorDiagnostics
}
const factorProject = (id: string) => ({ id, name: 'F', description: '', runs: [], sessions: [], diagnostics: [], studies: [], factorExplorer: null, intake: {} }) as unknown as ProjectSnapshot

// ------------------------------------------------------------------- 1. tab hidden on 404

test('1: the bars tab is not offered when the endpoint answers 404, and is offered once it answers bars or another error', async t => {
  setLanguage('en')
  const calls = serve(t, (url) => url.includes('project=old')
    ? new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    : url.includes('project=gone') ? json(404, { error: { code: 'studio.dataset-unknown', message: 'No dataset is bound to Project gone' } })
      : url.includes('project=odd') ? json(422, { error: { code: 'studio.limit', message: 'limit must be at least 10' } })
        : json(200, payload()))
  const old = await readBarsLoad(barsProbeUrl('old'))
  assert.equal(old.state, 'absent', 'an older server answers an unknown route with 404')
  assert.equal(barsTabShown(old), false)
  assert.deepEqual(await readBarsLoad(barsProbeUrl('gone')), { state: 'absent', code: 'studio.dataset-unknown', message: 'No recorded dataset is bound.' })
  assert.equal(barsTabShown((await readBarsLoad(barsProbeUrl('odd')))), true, 'a refusal other than 404 shows the tab, with the reason inside it')
  assert.equal(barsTabShown(await readBarsLoad(barsProbeUrl('new'))), true)
  assert.equal(barsTabShown({ state: 'loading' }), false, 'nothing is offered before the server answers')
  assert.equal(calls[0], '/api/v1/dataset-bars?project=old&limit=1', 'the probe reads one bar')
  // The probe answer is kept: reading again asks nothing.
  await readBarsLoad(barsProbeUrl('old'))
  assert.equal(calls.filter((u) => u.includes('project=old')).length, 1)

  // Strategy page: no tab on 404, and a #tab-bars link falls back to the backtest.
  const hidden = page('', <StrategyPage project={desk('old')} go={() => {}} />)
  assert.doesNotMatch(hidden, /id="tab-bars"/)
  assert.match(hidden, /id="tab-backtest"/)
  const linked = page('#tab-bars', <StrategyPage project={desk('old')} go={() => {}} />)
  assert.match(linked, /id="panel-backtest"/)
  assert.doesNotMatch(linked, /id="panel-bars"/)
  // A Project without verified intake is never asked: no request, no tab.
  const before = calls.length
  assert.doesNotMatch(page('', <StrategyPage project={{ ...desk('new'), intake: null }} go={() => {}} />), /id="tab-bars"/)
  assert.equal(calls.length, before)
  const shown = page('', <StrategyPage project={desk('new')} go={() => {}} />)
  assert.match(shown, /id="tab-bars"[^>]*>Price bars</)
  // A refusal is not kept (the next read retries), so the page asks again on mount and only then offers the tab.
  assert.equal(cachedBars(barsProbeUrl('odd')), undefined)

  // Factor evidence tabs (both Factor pages render these): the same gate.
  assert.doesNotMatch(page('', <FactorEvidenceSections study={study()} project={factorProject('gone')} />), /id="tab-bars"/)
  const factor = page('#tab-bars', <FactorEvidenceSections study={study()} project={factorProject('new')} />)
  assert.match(factor, /id="tab-evidence"[^>]*>Evidence<\/button><button[^>]*id="tab-bars"[^>]*aria-selected="true"[^>]*>Price bars</)
  assert.match(factor, /id="panel-bars"/)
  setLanguage('zh')
  try { assert.match(page('', <StrategyPage project={desk('new')} go={() => {}} />), /id="tab-bars"[^>]*>K 线</) } finally { setLanguage('en') }
})

// ------------------------------------------------------------------- 2. bars render from a fixture response

test('2: the panel draws the server bars as sent: asset choice, UTC range, bucket, volume and split markers', async t => {
  setLanguage('en')
  const fixture = payload()
  const calls = serve(t, () => json(200, fixture))
  const url = datasetBarsUrl('drawn')
  assert.equal(url, '/api/v1/dataset-bars?project=drawn')
  assert.equal((await readBarsLoad(url)).state, 'ready')
  assert.equal(calls.length, 1)
  const html = page('', <DatasetBarsPanel projectId="drawn" />)
  assert.match(html, /data-bars="30"/)
  assert.match(html, new RegExp(`data-last-time="${Date.parse(fixture.bars[29][0])}"`))
  assert.match(html, /<figcaption class="pc-caption mono" translate="no">crypto-1h · 1h · BINANCE · ALPHA<\/figcaption>/)
  assert.match(html, /<option value="ALPHA" translate="no" selected="">ALPHA<\/option><option value="BRAVO" translate="no">BRAVO<\/option>/)
  assert.match(html, /Range start \(UTC\)<input type="datetime-local" max="2024-03-02T19:00" value="2024-03-01T14:00"\/>/)
  assert.match(html, /Range end \(UTC\)<input type="datetime-local" min="2024-03-01T14:00" value="2024-03-02T19:00"\/>/)
  assert.match(html, /Bars per candle<select><option value="1" selected="">1<\/option><\/select>/)
  assert.match(html, /aria-label="Price bars for ALPHA: 30 bars from 2024-03-01 14:00 to 2024-03-02 19:00\./)
  assert.doesNotMatch(html, /bars omitted/)

  // Drawn as published: nothing is recomputed, null volume stays null, splits become labelled markers at their first bar.
  const chart = barsChart('drawn', fixture)
  assert.deepEqual(chart.bars.close, fixture.bars.map((row) => row[4]))
  assert.deepEqual(chart.bars.volume, fixture.bars.map((row) => row[5]))
  assert.equal(chart.bars.volume[3], null)
  assert.deepEqual(chart.splits.map((s) => [s.name, s.start]), [['train', Date.parse(fixture.bars[0][0])], ['validation', Date.parse(fixture.bars[20][0])]])
  assert.equal(chart.dataset.timeBasis, 'instant')
  assert.equal(barsChart('drawn', { ...fixture, dataset: { ...fixture.dataset, interval: '1d' } }).dataset.timeBasis, 'date')
  for (const layer of [chart.signal, chart.components, chart.markers, chart.equity]) assert.equal(layer.status, 'not-published')

  const view = { start: 0, end: 30 }
  assert.deepEqual(layoutChart(chart, view, 800, 460, [], { volume: true }).panes.map((p) => p.kind), ['price', 'volume'])
  assert.deepEqual(layoutChart(chart, view, 800, 460, []).panes.map((p) => p.kind), ['price'], 'the Run chart keeps its panes')
  const noVolume = barsChart('drawn', { ...fixture, bars: fixture.bars.map((row) => [...row.slice(0, 5), null] as BarRow) })
  assert.deepEqual(layoutChart(noVolume, view, 800, 460, [], { volume: true }).panes.map((p) => p.kind), ['price'], 'no pane without published volume')

  const texts: string[] = []
  let rects = 0
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => key in target ? target[key] : (...args: unknown[]) => { if (key === 'fillText') texts.push(String(args[0])); if (key === 'fillRect') rects += 1 },
    set: (target, key, value) => { target[key] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  const palette = (() => {
    const previous = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle
    try { return readPalette({} as Element) } finally { globalThis.getComputedStyle = previous }
  })()
  const layout = drawPrice(ctx, chart, view, 800, 460, palette, [], (name) => name, { volume: true })
  assert.ok(texts.includes('train') && texts.includes('validation'), 'split boundaries carry their names')
  assert.equal(layout.panes[1].kind, 'volume')
  assert.ok(rects >= 30 + 26, 'one candle and one volume bar per bar with volume')
})

// ------------------------------------------------------------------- 3. truncated → bucket control

test('3: a truncated answer names the omitted count and offers the suggested bucket in one click', () => {
  setLanguage('en')
  const truncated = payload('ALPHA', 30, { truncated: { omitted: 4200, suggestedBucket: 4 } })
  const queries: object[] = []
  const props = {
    projectId: 'p', load: { state: 'ready', payload: truncated } as BarsLoad, controls: truncated, query: { asset: 'ALPHA' }, draft: { from: '', to: '' },
    suggested: [4], onQuery: (q: object) => queries.push(q), onDraft: () => {},
  }
  const html = renderToStaticMarkup(<BarsView {...props} />)
  assert.match(html, /role="status" data-omitted="4200">4200 bars omitted <button type="button" class="abtn">Use bucket 4<\/button>/)
  assert.match(html, /Bars per candle<select><option value="1" selected="">1<\/option><option value="4">4<\/option><\/select>/)
  // One click asks the server for the suggested bucket, keeping the rest of the query.
  const button = findElement(BarsView(props), (p) => p.type === 'button' && p.children === 'Use bucket 4')!
  ;(button.onClick as () => void)()
  assert.deepEqual(queries, [{ asset: 'ALPHA', bucket: 4 }])
  assert.equal(datasetBarsUrl('p', queries[0]), '/api/v1/dataset-bars?project=p&asset=ALPHA&bucket=4')
  assert.deepEqual(bucketChoices(4, [4, 16]), [1, 4, 16])
  assert.deepEqual(bucketChoices(1, []), [1])
  // Range: the typed UTC inputs become Core's UTC closes on Show.
  const form = findElement(BarsView({ ...props, draft: { from: '2024-03-01T15:00', to: '' } }), (p) => typeof p.onSubmit === 'function')!
  ;(form.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} })
  assert.deepEqual(queries[1], { asset: 'ALPHA', from: '2024-03-01T15:00:00Z', to: undefined })
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<BarsView {...props} />)
    assert.match(zh, /已省略 4200 根 K 线/)
    assert.match(zh, /改为每 4 根合并/)
    assert.match(zh, /区间起点 \(UTC\)/)
  } finally { setLanguage('en') }
  // Other errors replace the chart with the server's reason.
  const refused = renderToStaticMarkup(<BarsView {...props} load={{ state: 'error', code: 'studio.asset-unknown', message: 'Asset ZULU is not in dataset crypto-1h' }} />)
  assert.match(refused, /role="alert" data-code="studio.asset-unknown">Asset ZULU is not in dataset crypto-1h</)
  assert.doesNotMatch(refused, /class="pc"/)
})

function findElement(node: unknown, match: (props: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const hit = findElement(child, match); if (hit) return hit } return null }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const props = (node as { props: Record<string, unknown> }).props
  return match(props) ? props : findElement(props.children, match)
}

// ------------------------------------------------------------------- 4. asset change discards a stale response

test('4: changing the asset while a request is out aborts it and drops its late answer', async t => {
  const pending = new Map<string, (r: Response) => void>()
  const aborted: string[] = []
  serve(t, (url, init) => new Promise<Response>((resolveResponse, reject) => {
    pending.set(url, resolveResponse)
    init?.signal?.addEventListener('abort', () => { aborted.push(url); reject(new DOMException('aborted', 'AbortError')) })
  }))
  const applied: [string, string][] = []
  const loader = barsLoader((url, load) => applied.push([url, load.state === 'ready' ? load.payload.asset : load.state]))
  const alpha = datasetBarsUrl('race', { asset: 'ALPHA' })
  const bravo = datasetBarsUrl('race', { asset: 'BRAVO' })
  loader.load(alpha)
  loader.load(bravo)
  await settle()
  assert.deepEqual(aborted, [alpha], 'the earlier request is aborted when the asset changes')
  pending.get(bravo)!(json(200, payload('BRAVO')))
  pending.get(alpha)!(json(200, payload('ALPHA')))
  await settle()
  assert.deepEqual(applied, [[alpha, 'loading'], [bravo, 'loading'], [bravo, 'BRAVO']])
  assert.equal(cachedBars(alpha), undefined, 'an aborted read leaves nothing behind')

  // A late answer that is not aborted (another read function) is still dropped by the request token.
  const late: ((load: BarsLoad) => void)[] = []
  const seen: string[] = []
  const tokens = barsLoader((_, load) => seen.push(load.state === 'ready' ? load.payload.asset : load.state), () => new Promise<BarsLoad>((r) => late.push(r)))
  tokens.load(datasetBarsUrl('token', { asset: 'ALPHA' }))
  tokens.load(datasetBarsUrl('token', { asset: 'BRAVO' }))
  late[1]({ state: 'ready', payload: payload('BRAVO') })
  late[0]({ state: 'ready', payload: payload('ALPHA') })
  await settle()
  assert.deepEqual(seen, ['loading', 'loading', 'BRAVO'])
  tokens.load(datasetBarsUrl('token', { asset: 'ALPHA', bucket: 4 }))
  tokens.cancel()
  late[2]({ state: 'ready', payload: payload('ALPHA') })
  await settle()
  assert.deepEqual(seen, ['loading', 'loading', 'BRAVO', 'loading'], 'leaving the tab drops the answer still on its way')
  // The panel wires the same loader: its effect starts one load per URL and cancels on change.
  assert.match(source('pages/chart/datasetBars.ts'), /useEffect\(\(\) => \{\s*const own = loader\.current!\s*if \(url\) own\.load\(url\)\s*return \(\) => own\.cancel\(\)\s*\}, \[url\]\)/)
})

// ------------------------------------------------------------------- 5. intake window on an intraday package

test('5: the intake form offers the analysis window on an intraday package from the server flag, as UTC date and time', () => {
  setLanguage('en')
  const supported = { windowSupported: { supported: true, reason: null } }
  assert.deepEqual(intakeWindow({ schemaVersion: 2, baseInterval: '1h' }, supported), { utc: true, reason: null })
  assert.deepEqual(intakeWindow({ schemaVersion: 3, frequency: '5m' }, supported), { utc: true, reason: null })
  assert.deepEqual(intakeWindow({ schemaVersion: 2, baseInterval: '1d' }, supported), { utc: false, reason: null }, 'a timestamped daily package keeps dates')
  assert.deepEqual(intakeWindow({ schemaVersion: 2, baseInterval: '1h' }, undefined), { utc: true, reason: 'Loading…' })
  assert.deepEqual(intakeWindow({ schemaVersion: 2, baseInterval: '1h' }, { windowSupported: { supported: false, reason: 'intake.window-unsupported' } }),
    { utc: true, reason: 'A date window applies only to daily date-only packages.' })
  assert.deepEqual(intakeWindow({ schemaVersion: 2, baseInterval: '1h' }, null), { utc: true, reason: 'Only daily V1 or V4 Factor Lab packages support this setting.' }, 'a server without the flag refuses intraday windows')
  // Daily packages and raw CSV keep the date window unchanged.
  assert.equal(intakeWindow({ schemaVersion: 1 }, supported), undefined)
  assert.equal(intakeWindow({ schemaVersion: 4 }, null), undefined)
  assert.equal(intakeWindow(null, undefined), undefined)

  const props = { inventory: undefined, onChange: () => {}, onInspect: () => {}, inspectReason: null }
  const intraday = renderToStaticMarkup(<AnalysisParameters {...props} value={{ ...defaultAnalysis, start: '2024-03-01T14:30:00Z', end: '2024-03-08T21:00:00Z' }} daily={false} windowField={{ utc: true, reason: null }} />)
  assert.match(intraday, /Analysis window start \(UTC\)<input class="fe-input" type="datetime-local" value="2024-03-01T14:30"\/>/)
  assert.match(intraday, /Analysis window end \(UTC\)<input class="fe-input" type="datetime-local" value="2024-03-08T21:00"\/>/)
  assert.match(intraday, /Only daily V1 or V4 Factor Lab packages support this setting\./, 'the cross-section settings stay daily-only')
  const refused = renderToStaticMarkup(<AnalysisParameters {...props} value={defaultAnalysis} daily={false} windowField={{ utc: true, reason: 'A date window applies only to daily date-only packages.' }} />)
  assert.match(refused, /type="datetime-local" disabled="" value=""\/><small class="muted">A date window applies only to daily date-only packages\.<\/small>/)
  const daily = renderToStaticMarkup(<AnalysisParameters {...props} value={{ ...defaultAnalysis, start: '2024-03-01' }} />)
  assert.match(daily, /Start date<input class="fe-input" type="date" value="2024-03-01"\/>/)
  const legacy = renderToStaticMarkup(<AnalysisParameters {...props} value={defaultAnalysis} daily={false} />)
  assert.match(legacy, /Start date<input class="fe-input" type="date" disabled="" value=""\/>/, 'without the field the window follows daily, as before')
  // Typed UTC date and time go out as Core's UTC closes; the intake reads the flag for the chosen staged package.
  assert.match(source('pages/AnalysisParameters.tsx'), /onChange=\{e => set\(\{ \[k\]: utc \? inputClose\(e\.target\.value\) : e\.target\.value \}\)\}/)
  const intake = source('pages/intake/DataIntake.tsx')
  assert.match(intake, /getDatasets\(bootstrap\)\.then\(list => \{ if \(current\) setSupport\(\{ source, support: list\.datasets\.find\(d => d\.path === source\)\?\.parameterSupport \?\? null \}\) \}\)/)
  assert.match(intake, /<AnalysisParameters \{\.\.\.analysis\} daily=\{dailyPackage\(inspection\?\.package\)\} windowField=\{windowField\}/)
  setLanguage('zh')
  try { assert.match(renderToStaticMarkup(<AnalysisParameters {...props} value={defaultAnalysis} daily={false} windowField={{ utc: true, reason: null }} />), /分析区间起点（UTC）<input class="fe-input" type="datetime-local"/) } finally { setLanguage('en') }
})

// ------------------------------------------------------------------- 6. group choices in the Study parameters help

test('6: the groups help names the server’s published choices, else the older fixed list', () => {
  const en = (a: string) => a
  const zh = (_: string, b: string) => b
  const groups = (choices?: number[] | null, tr: (a: string, b: string) => string = en) => studyParamRows(study(), null, tr, undefined, choices).find((r) => r.id === 'groups')!.frozen
  assert.match(groups([3, 5, 10, 20]), /\(3, 5, 10 or 20 in the new-idea form\)/)
  assert.match(groups([20, 3, 5]), /\(3, 5 or 20 in the new-idea form\)/)
  assert.match(groups([5]), /\(5 in the new-idea form\)/)
  assert.match(groups(), /\(3, 5 or 10 in the new-idea form\)/)
  assert.match(groups([]), /\(3, 5 or 10 in the new-idea form\)/)
  assert.match(groups([3, 5, 10, 20], zh), /可选 3、5、10 或 20）/)
  assert.match(source('pages/IdeaWorkbench.tsx'), /const groupChoices = idea\?\.parameterSupport\?\.groupsSupported\?\.choices/)
})
