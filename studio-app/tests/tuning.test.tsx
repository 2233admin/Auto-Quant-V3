import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ExperimentRow, FactorCumulativePoint, ProjectSnapshot, SessionSnapshot, TrialRow } from '../src/api'
import { setLanguage, translate } from '../src/i18n'
import { SessionView, TuningIndex } from '../src/library/Tuning'
import { AttemptChart, AttemptRunChart, CurveFigure, OverlaidCurves, curveAttempts } from '../src/library/TuningCurves'
import { AttemptMatrix, MatrixLegend, TrialSpend } from '../src/library/TuningMatrix'
import { MAX_PICKS, attemptsOf, decisionCounts, defaultPicks, drawable, togglePick } from '../src/library/tuningAttempts'
import type { Comparison, HistoryRun } from '../src/library/runHistoryApi'

// Test-split sentinels: none of these may ever reach the markup.
const HIDDEN = /876\.5432|9876\.5|99999/
// The test runner bundles this file elsewhere, so paths are taken from the working directory (the package, or the repository root above it).
const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')

const trial = (runId: string, sequence: number, verdict: string, value: number | null, extra: Partial<TrialRow> = {}): TrialRow => ({
  role: sequence === 0 ? 'baseline' : 'candidate', sequence, experimentId: sequence ? `exp-${sequence}` : null, runId, status: value === null ? 'failed' : 'succeeded',
  verdict, hypothesis: `Hypothesis ${sequence}`, primaryValue: value, objectiveImprovementVsBaseline: null, isCurrentLeader: runId === 'run-3',
  metrics: { validationMeanIc: value, testMeanIc: 876.5432 }, errors: [], ...extra,
})
const experiment = (sequence: number, verdict: string, candidateValue: number | null, leaderValue: number): ExperimentRow => ({
  id: `exp-${sequence}`, sequence, verdict, hypothesis: `Hypothesis ${sequence}`, leaderValue, candidateValue,
  improvement: candidateValue === null ? null : candidateValue - leaderValue, runId: `run-${sequence}`, completedAt: `2026-11-0${sequence}T00:00:00Z`,
})

function session(overrides: Partial<SessionSnapshot> = {}, family = 'factor'): SessionSnapshot {
  return {
    session: { id: 'session-a', status: 'active', studyId: 'ohlcv-factor-quality', leader: { runId: 'run-3' } },
    selectionIntegrity: { selectionSplit: 'validation', candidateTrials: 5, researchFamily: { id: 'fam', uniqueSourceTrials: 6, totalExecutions: 9, trialCountAssumption: 'distinct-source', reproducible: true } },
    // Listed out of order on purpose: the view orders by sequence.
    experiments: [experiment(2, 'KEEP', 0.014, 0.01), experiment(1, 'REVERT', 0.008, 0.01), experiment(3, 'KEEP', 0.018, 0.014), experiment(4, 'CRASH', null, 0.018), experiment(5, 'REVERT', 0.012, 0.018)],
    decisionMatrix: {
      metricFamily: family,
      objective: { direction: 'maximize', metric: 'validation_mean_ic' },
      scope: { trialLimit: 3, totalCandidateTrials: 5, displayedCandidateTrials: 3, omittedCandidateTrials: 2 },
      trials: [trial('run-0', 0, 'BASELINE', 0.01), trial('run-3', 3, 'KEEP', 0.018), trial('run-4', 4, 'CRASH', null), trial('run-5', 5, 'REVERT', 0.012)],
    } as SessionSnapshot['decisionMatrix'],
    ...overrides,
  }
}
const project = (s: SessionSnapshot) => ({ id: 'proj', name: 'Proj', sessions: [s], runs: [], portfolioExplorer: null } as unknown as ProjectSnapshot)
const en = (a: string) => a
const zh = (_: string, b: string) => b
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length
const view = (s: SessionSnapshot, extra: { picks?: string[]; onPicks?: (picks: string[]) => void } = {}) => renderToStaticMarkup(<SessionView project={project(s)} session={s} go={() => {}} {...extra} />)
const pressed = (html: string) => [...html.matchAll(/data-run="([^"]+)" data-decision="[^"]+" aria-pressed="true"/g)].map((m) => m[1])
function inChinese<T>(run: () => T): T {
  setLanguage('zh')
  try { return run() } finally { setLanguage('en') }
}

test('tuning counts evaluated Runs including baseline, not rows in a capped matrix', () => {
  const snapshot = project(session({ selectionIntegrity: { candidateTrials: 7, evaluatedRuns: 8 } }))
  const html = renderToStaticMarkup(<TuningIndex all={[{ project: snapshot, summary: { id: 'p', name: 'P' } as never, state: 'ready' }]} go={() => {}} />)
  assert.match(html, /Session evaluated Runs \(including baseline\)/)
  assert.match(html, />8<\/td>/)
})

test('attempts list every Experiment in sequence after the baseline, copied from Core', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(attempts.map((a) => a.runId), ['run-0', 'run-1', 'run-2', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(attempts.map((a) => a.decision), ['BASELINE', 'REVERT', 'KEEP', 'KEEP', 'CRASH', 'REVERT'])
  assert.deepEqual(attempts.map((a) => a.value), [0.01, 0.008, 0.014, 0.018, null, 0.012])
  assert.deepEqual(attempts.map((a) => a.leaderValue), [null, 0.01, 0.01, 0.014, 0.018, 0.018])
  assert.deepEqual(attempts.filter((a) => a.leader).map((a) => a.runId), ['run-3'])
  // Only the capped decision matrix rows reach the ranked table.
  assert.deepEqual(attempts.filter((a) => a.inMatrix).map((a) => a.runId), ['run-0', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(decisionCounts(attempts), { BASELINE: 1, KEEP: 2, REVERT: 2, CRASH: 1, OTHER: 0 })
  assert.equal(drawable(attempts[4]), false)
})

test('older payloads without Experiments fall back to the matrix rows, and unknown verdicts stay visible in both languages', () => {
  const s = session({ experiments: [] })
  s.decisionMatrix!.trials![3] = trial('run-5', 5, 'PENDING', 0.012)
  const attempts = attemptsOf(s)
  assert.deepEqual(attempts.map((a) => a.runId), ['run-0', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(decisionCounts(attempts), { BASELINE: 1, KEEP: 1, REVERT: 0, CRASH: 1, OTHER: 1 })
  const html = renderToStaticMarkup(<MatrixLegend attempts={attempts} picks={[]} />)
  assert.match(html, /data-decision="OTHER"><svg[\s\S]*?<span>Other verdict<\/span>/)
  // The bucket name is not a Core word and has its own Chinese label.
  const chinese = inChinese(() => renderToStaticMarkup(<MatrixLegend attempts={attempts} picks={[]} />))
  assert.match(chinese, /data-decision="OTHER"><svg[\s\S]*?<span>其他判决<\/span>/)
  assert.doesNotMatch(chinese, /OTHER</)
})

test('picks start at baseline, leader and latest finished attempt; a pick past the limit names the attempt it released', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(defaultPicks(attempts), ['run-0', 'run-3', 'run-5'])
  assert.deepEqual(togglePick(['run-0', 'run-3'], 'run-3'), { picks: ['run-0'], released: null })
  assert.deepEqual(togglePick(['run-0'], 'run-2'), { picks: ['run-0', 'run-2'], released: null })
  const full = ['run-0', 'run-1', 'run-2', 'run-3']
  assert.equal(full.length, MAX_PICKS)
  assert.deepEqual(togglePick(full, 'run-5'), { picks: ['run-1', 'run-2', 'run-3', 'run-5'], released: 'run-0' })
  // A crashed pick is shown as picked but has no curve.
  assert.deepEqual(curveAttempts(attempts, ['run-4', 'run-3', 'run-0']).map((a) => a.runId), ['run-0', 'run-3'])
})

test('the matrix announces an attempt it released past the pick limit', () => {
  const attempts = attemptsOf(session())
  const quiet = renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={['run-1', 'run-2', 'run-3', 'run-5']} metric="validation_mean_ic" onToggle={() => {}} released={null} />)
  // The live region is always present, so the next change is read out.
  assert.match(quiet, /<p class="sr-only" role="status" aria-live="polite"><\/p>/)
  const html = renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={['run-1', 'run-2', 'run-3', 'run-5']} metric="validation_mean_ic" onToggle={() => {}} released="run-0" />)
  assert.match(html, /<p class="sr-only" role="status" aria-live="polite">Baseline unpicked: at most 4 attempts can be picked\.<\/p>/)
  const chinese = inChinese(() => renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={[]} metric="validation_mean_ic" onToggle={() => {}} released="run-1" />))
  assert.match(chinese, /role="status" aria-live="polite">已取消选择尝试 1：最多可选 4 次尝试。<\/p>/)
  assert.match(view(session()), /<p class="sr-only" role="status" aria-live="polite"><\/p>/)
})

test('the matrix shows decision glyph, word, objective value and leader per cell, plus counts and the trial spend', () => {
  const html = view(session())
  assert.equal(count(html, /<button type="button" class="tn-cell /g), 6)
  assert.deepEqual(pressed(html), ['run-0', 'run-3', 'run-5'])
  assert.match(html, /class="tn-cell is-keep is-leader is-picked" data-run="run-3"/)
  assert.match(html, /data-run="run-3"[^>]*>.*?<span class="tn-cell-value mono">0\.0180<\/span><span class="tn-cell-lead">leader<\/span>/)
  assert.match(html, /class="tn-cell is-crash" data-run="run-4"[^>]*aria-label="Attempt 4, CRASH, Run failed, validation_mean_ic —"/)
  assert.match(html, /data-run="run-0"[^>]*aria-label="Baseline, Run succeeded, validation_mean_ic 0\.0100"/)
  // Attempts Core left out of its capped matrix say so, because a pick there highlights no row.
  assert.match(html, /data-run="run-1"[^>]*aria-label="Attempt 1, REVERT, validation_mean_ic 0\.0080, not listed in the ranked table"/)
  assert.equal(count(html, /not listed in the ranked table/g), 4)
  for (const [d, n] of [['BASELINE', 1], ['KEEP', 2], ['REVERT', 2], ['CRASH', 1]] as const) assert.match(html, new RegExp(`data-decision="${d}"><svg[\\s\\S]*?data-count="${n}"`))
  assert.doesNotMatch(html, /data-decision="OTHER"><svg/)
  // The ranked table highlights the picks it lists.
  assert.equal(count(html, /<tr class="is-open is-picked"/g), 3)
  assert.match(html, /Picked for the curves and table: 3 of at most 4<\/span>/)
  // The declared selection split is named in the run chart and the ranked table captions.
  assert.equal(count(html, /Values are in-sample on the validation split, the selection split Core declares for this Study\./g), 2)
  // Factor lane with picks: the curves are requested from the read-only comparison (no fetch in a server render).
  assert.match(html, /Loading the published curves/)
  assert.doesNotMatch(html, HIDDEN)
  // Read-only: no grid declaration form and no apply-best control.
  assert.doesNotMatch(html, /<form|<input/)
  assert.doesNotMatch(html, /<button[^>]*>[^<]*(apply|应用)/i)
})

test('an undeclared selection split is never named, in either language', () => {
  for (const s of [session({ selectionIntegrity: { selectionSplit: 'unspecified', candidateTrials: 5 } }, 'generic'), session({ selectionIntegrity: undefined }, 'generic')]) {
    const html = view(s)
    assert.equal(count(html, /Core declares no selection split for this Study\./g), 2)
    assert.doesNotMatch(html, /in-sample|selection split[^.]*declares for|validation split/)
    const chinese = inChinese(() => view(s))
    assert.equal(count(chinese, /Core 未为此研究声明选择数据段。/g), 2)
    assert.doesNotMatch(chinese, /样本内|验证集/)
  }
  const declared = inChinese(() => view(session()))
  assert.equal(count(declared, /数值为 Core 为此研究声明的选择数据段（验证集）上的样本内结果。/g), 2)
  assert.doesNotMatch(declared, /validation 数据段/)
  assert.match(renderToStaticMarkup(<AttemptRunChart attempts={attemptsOf(session())} metric="primary_eligible_event_count" split={null} />), /Core declares no selection split for this Study\./)
})

test('picks held by the page outlive a remount; attempts no longer listed drop out and an empty pick set stays empty', () => {
  const html = view(session(), { picks: ['run-1', 'run-2', 'run-gone'], onPicks: () => {} })
  assert.deepEqual(pressed(html), ['run-1', 'run-2'])
  assert.match(html, /Picked for the curves and table: 2 of at most 4; 2 not listed in the ranked table<\/span>/)
  assert.equal(count(html, /<tr class="is-open is-picked"/g), 0)
  assert.deepEqual(pressed(view(session(), { picks: [], onPicks: () => {} })), [])
  // Until the user picks, the page shows the opening picks.
  assert.deepEqual(pressed(view(session(), { picks: undefined, onPicks: () => {} })), ['run-0', 'run-3', 'run-5'])
  assert.match(inChinese(() => view(session(), { picks: ['run-1'], onPicks: () => {} })), /已选入曲线和表格：1 个，最多 4 个；1 个不在排名表中/)
})

test('a Session whose decision matrix Core could not publish still shows its attempts and the trial spend', () => {
  const html = view(session({ decisionMatrix: null }))
  assert.doesNotMatch(html, /no recorded trials/)
  assert.equal(count(html, /<button type="button" class="tn-cell /g), 5)
  assert.match(html, /Session candidate attempts \(excluding baseline\): 5; family Run executions \(including baseline and repeats\): 9/)
  assert.match(html, /5 cells shown\./)
  // Counters and the ranked table read matrix rows, so they say there are none instead of showing zeros.
  assert.doesNotMatch(html, /id="tn-counters"/)
  assert.match(html, /Core published no decision matrix rows for this Session, so there is no ranked table\./)
  assert.match(html, /Core publishes no metric family for this Session, so no per-attempt curve is overlaid\./)
  assert.match(view(session({ experiments: [], decisionMatrix: null })), /This Session has no recorded trials yet\./)
})

test('the trial spend line reads Core counts in order and stays one well-formed sentence', () => {
  const html = inChinese(() => renderToStaticMarkup(<><TrialSpend session={session()} shown={6} /><AttemptMatrix attempts={attemptsOf(session())} picks={[]} metric="validation_mean_ic" onToggle={() => {}} released={null} /></>))
  assert.match(html, /会话候选尝试（不含基线）：5；研究族运行次数（含基线及重复执行）：9/)
  for (const word of ['基线', '保留', '还原', '崩溃', '最佳']) assert.ok(html.includes(word), word)
  const none = renderToStaticMarkup(<TrialSpend session={{}} shown={0} />)
  assert.match(none, /Core publishes no attempt count for this Session\. The more attempts, the weaker the best of them is as evidence\./)
  assert.doesNotMatch(none, /\.\./)
  const noneZh = inChinese(() => renderToStaticMarkup(<TrialSpend session={{}} shown={0} />))
  assert.match(noneZh, /Core 没有发布此会话的尝试次数。尝试越多/)
  assert.doesNotMatch(noneZh, /。。/)
  const familyOnly = { selectionIntegrity: { researchFamily: { id: 'fam', uniqueSourceTrials: 6, totalExecutions: 9, trialCountAssumption: 'distinct-source', reproducible: true } } }
  assert.match(renderToStaticMarkup(<TrialSpend session={familyOnly} shown={0} />), /Core publishes no attempt count for this Session; family Run executions \(including baseline and repeats\): 9/)
  // A capped view says how many cells it shows; one attempt is singular.
  assert.match(renderToStaticMarkup(<TrialSpend session={session()} shown={4} />), /4 cells shown\./)
  assert.match(renderToStaticMarkup(<TrialSpend session={{ selectionIntegrity: { candidateTrials: 0 } }} shown={1} />), /excluding baseline\): 0/)
  // The complete matrix scope is authoritative; a partial Experiment list is not.
  const scoped = { decisionMatrix: { scope: { trialLimit: 3, totalCandidateTrials: 7, displayedCandidateTrials: 3, omittedCandidateTrials: 4 } }, experiments: [experiment(1, 'KEEP', 0.01, 0.01)] }
  assert.match(renderToStaticMarkup(<TrialSpend session={scoped} shown={8} />), /excluding baseline\): 7/)
  const listed = { experiments: [experiment(1, 'KEEP', 0.01, 0.01), experiment(2, 'REVERT', 0.01, 0.01), experiment(3, 'KEEP', 0.02, 0.01)] }
  assert.match(renderToStaticMarkup(<TrialSpend session={listed} shown={4} />), /Core publishes no attempt count/)
})

test('overlaid curves draw the full published curve of each pick, test only past the shared gate, and say what the level is', () => {
  const attempts = attemptsOf(session())
  const drawn = curveAttempts(attempts, ['run-5', 'run-0', 'run-3'])
  const pts = (seed: number, test: number): FactorCumulativePoint[] => [
    { timestamp: '2026-01-01', split: 'train', role: 'train', low: 1, middle: 1, high: 1, spread: 1 + seed },
    { timestamp: '2026-02-01', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.1 + seed },
    { timestamp: '2026-02-02', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.2 + seed },
    { timestamp: '2026-03-01', split: 'test', role: 'test', low: 1, middle: 1, high: 1, spread: test },
  ]
  const sealed = (seed: number) => ({ protocol: { testRole: 'sealed' }, summary: { validation: {} as never, testAudit: null }, points: pts(seed, 9876.5) })
  const comparison: Comparison = { status: 'comparable', runs: drawn.map((a) => ({ id: a.runId } as HistoryRun)), differences: [], runDifferences: [], metrics: [], factors: [sealed(0), sealed(0.01), sealed(0.02)], trialFamilies: null }
  const html = renderToStaticMarkup(<CurveFigure comparison={comparison} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(html, /data-letter="A"><strong class="mono">A<\/strong> Baseline \(grey\)/)
  assert.match(html, /data-letter="B"><strong class="mono">B<\/strong> Attempt 3, KEEP \(solid\)/)
  assert.match(html, /data-letter="C"><strong class="mono">C<\/strong> Attempt 5, REVERT \(dashed\)/)
  // Train and validation are drawn as published (three points each); the sealed test point never is.
  assert.equal(count(html, /<td>train, validation<\/td><td class="mono">3<\/td>/g), 3)
  assert.match(html, /<td class="mono">1\.2200<\/td>/)
  assert.doesNotMatch(html, HIDDEN)
  // The level is named for what it is: a growth multiple compounded from the first published bar, train included.
  assert.match(html, /Level at the last drawn point \(growth multiple compounded from the first published bar\)/)
  assert.match(html, /<caption class="small muted">Drawn curves: each level is a growth multiple compounded from the first published bar<\/caption>/)
  assert.match(html, /Cumulative high-minus-low growth multiple, compounded from the first published bar across the train and validation splits/)
  assert.doesNotMatch(html, /split only|Last published level/)
  // Overlap is stated as conditional on the horizon, not as a fact of every Run.
  assert.match(html, /with a horizon above 1 bar the forward returns overlap, which can overstate compounded growth/)
  assert.doesNotMatch(html, /Gross of costs, overlapping forward returns/)
  assert.match(html, /href="[^"]*view=compare[^"]*"/)
  // An audited, visible-diagnostic test split passes the shared gate and is drawn with the rest.
  const visible = { protocol: { testRole: 'visible-diagnostic' }, summary: { validation: {} as never, testAudit: {} as never }, points: pts(0, 1.5) }
  const audited = renderToStaticMarkup(<CurveFigure comparison={{ ...comparison, factors: [visible, sealed(0.01), sealed(0.02)] }} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(audited, /<td>train, validation, test<\/td><td class="mono">4<\/td><td class="mono">1\.5000<\/td>/)
  assert.equal(count(audited, /<td>train, validation<\/td><td class="mono">3<\/td>/g), 2)
  // Split names are Chinese words inside Chinese text.
  const chinese = inChinese(() => renderToStaticMarkup(<CurveFigure comparison={comparison} drawn={drawn} projectId="proj" tr={zh} />))
  assert.equal(count(chinese, /<td>训练集、验证集<\/td>/g), 3)
  assert.doesNotMatch(chinese, /validation|train/)
  const refused = renderToStaticMarkup(<CurveFigure comparison={{ ...comparison, status: 'not-comparable', differences: [{ field: 'datasetId', reason: 'differs', values: [], runs: [1] }] }} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(refused, /Core marks these Runs not comparable \(datasetId\), so no curve is overlaid\./)
  assert.doesNotMatch(refused, /<svg/)
})

test('without per-attempt curves the page says so and keeps the run chart', () => {
  const s = session({}, 'portfolio')
  const attempts = attemptsOf(s)
  const html = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={defaultPicks(attempts)} family="portfolio" />)
  assert.match(html, /publishes one objective value per attempt and no per-attempt curve/)
  const unknown = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={defaultPicks(attempts)} family={null} />)
  assert.match(unknown, /Core publishes no metric family for this Session, so no per-attempt curve is overlaid\./)
  const few = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={['run-4', 'run-3']} family="factor" />)
  assert.match(few, /Pick two to four finished attempts/)
  const table = renderToStaticMarkup(<AttemptRunChart attempts={attempts} metric="validationMeanNetSharpe" split="validation" />)
  assert.match(table, /<tr data-run="run-4"><th scope="row">Attempt 4<\/th><td>CRASH<\/td><td class="mono">—<\/td><td class="mono">0\.0180<\/td><\/tr>/)
  assert.equal(count(table, /<tr data-run=/g), 6)
})

test('the run chart places Core values only: squares, a crash cross, the leader ring and one step line', () => {
  const attempts = attemptsOf(session())
  const svg = renderToStaticMarkup(<AttemptChart attempts={attempts} width={600} height={240} tr={en} />)
  assert.equal(count(svg, /<rect class="tn-pt /g), 5)
  assert.equal(count(svg, /<path class="tn-pt is-crash"/g), 1)
  assert.equal(count(svg, /<circle class="tn-pt-ring"/g), 1)
  const step = /<path class="tn-step" d="([^"]+)" data-series="leader"/.exec(svg)?.[1] ?? ''
  assert.equal(count(step, /M/g), 1)
  assert.equal(count(step, /H/g), 5)
  assert.match(svg, /aria-label="Objective value of 6 attempts in sequence order/)
  assert.match(renderToStaticMarkup(<AttemptChart attempts={attempts.map((a) => ({ ...a, value: null, leaderValue: null }))} width={600} height={240} tr={(e, z) => translate('en', e, z)} />), /No attempt has a published objective value yet\./)
})

test('every attempt cell keeps a visible keyboard focus ring, the leader included', () => {
  const css = readFileSync(join(pkg, 'src/library/tuning.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }))
  // A state rule that sets an outline replaces the focus ring whenever a cell in that state has focus.
  for (const r of rules.filter((r) => /\.tn-cell(?![\w-])/.test(r.selector) && !r.selector.includes(':focus-visible'))) assert.doesNotMatch(r.body, /outline/, r.selector)
  const body = (selector: string) => rules.find((r) => r.selector === selector)?.body ?? ''
  assert.match(body('.tn-cell:focus-visible'), /outline: var\(--focus-ring\)/)
  // The leader ring is a 2px shadow; on the leader the focus ring sits clear outside it, so both stay visible.
  assert.match(body('.tn-cell.is-leader'), /box-shadow: 0 0 0 2px var\(--signal-graphic\)/)
  assert.match(body('.tn-cell.is-leader.is-picked'), /box-shadow: 0 0 0 2px var\(--signal-graphic\), inset 0 -3px 0 var\(--text\)/)
  const offset = Number(/outline-offset: (\d+)px/.exec(body('.tn-cell.is-leader:focus-visible'))?.[1] ?? 0)
  assert.ok(offset >= 4, `leader focus ring offset ${offset}px must clear the 2px leader ring`)
})
