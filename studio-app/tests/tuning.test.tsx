import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ExperimentRow, FactorCumulativePoint, ProjectSnapshot, SessionSnapshot, TrialRow } from '../src/api'
import { setLanguage, translate } from '../src/i18n'
import { SessionView } from '../src/library/Tuning'
import { AttemptChart, AttemptRunChart, CurveFigure, OverlaidCurves, curveAttempts } from '../src/library/TuningCurves'
import { AttemptMatrix, MatrixLegend, TrialSpend } from '../src/library/TuningMatrix'
import { MAX_PICKS, attemptsOf, decisionCounts, defaultPicks, drawable, selectionSplitOf, splitSegment, togglePick } from '../src/library/tuningAttempts'
import type { Comparison, HistoryRun } from '../src/library/runHistoryApi'

// Test-split sentinels: none of these may ever reach the markup.
const HIDDEN = /876\.5432|9876\.5|99999/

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
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length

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

test('older payloads without Experiments fall back to the matrix rows, and unknown verdicts stay visible', () => {
  const s = session({ experiments: [] })
  s.decisionMatrix!.trials![3] = trial('run-5', 5, 'PENDING', 0.012)
  const attempts = attemptsOf(s)
  assert.deepEqual(attempts.map((a) => a.runId), ['run-0', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(decisionCounts(attempts), { BASELINE: 1, KEEP: 1, REVERT: 0, CRASH: 1, OTHER: 1 })
  const html = renderToStaticMarkup(<MatrixLegend attempts={attempts} picks={[]} />)
  assert.match(html, /data-decision="OTHER"/)
})

test('picks start at baseline, leader and latest finished attempt and stay within the comparison limit', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(defaultPicks(attempts), ['run-0', 'run-3', 'run-5'])
  assert.deepEqual(togglePick(['run-0', 'run-3'], 'run-3'), ['run-0'])
  assert.deepEqual(togglePick(['run-0'], 'run-2'), ['run-0', 'run-2'])
  const full = ['run-0', 'run-1', 'run-2', 'run-3']
  assert.equal(full.length, MAX_PICKS)
  assert.deepEqual(togglePick(full, 'run-5'), ['run-1', 'run-2', 'run-3', 'run-5'])
  // A crashed pick is shown as picked but has no curve.
  assert.deepEqual(curveAttempts(attempts, ['run-4', 'run-3', 'run-0']).map((a) => a.runId), ['run-0', 'run-3'])
})

test('curves keep only the selection split; a test slice needs the shared test gate', () => {
  const p = (split: 'train' | 'validation' | 'test', spread: number): FactorCumulativePoint => ({ timestamp: `2026-01-0${spread}`, split, role: split, low: 1, middle: 1, high: 1, spread })
  const points = [p('train', 1), p('validation', 2), p('validation', 3), p('test', 4)]
  assert.deepEqual(splitSegment({ protocol: { testRole: 'sealed' }, summary: { testAudit: null }, points }, 'validation').map((x) => x.spread), [2, 3])
  assert.deepEqual(splitSegment({ protocol: { testRole: 'sealed' }, summary: { testAudit: {} }, points }, 'test'), [])
  assert.deepEqual(splitSegment({ protocol: { testRole: 'visible-diagnostic' }, summary: { testAudit: {} }, points }, 'test').map((x) => x.spread), [4])
  assert.equal(selectionSplitOf(session()), 'validation')
  assert.equal(selectionSplitOf(session({ selectionIntegrity: { selectionSplit: 'unspecified' } })), 'validation')
  assert.equal(selectionSplitOf(session({ selectionIntegrity: { selectionSplit: 'test' } })), 'validation')
})

test('the matrix shows decision glyph, word, objective value and leader per cell, plus counts and the trial spend', () => {
  const s = session()
  const html = renderToStaticMarkup(<SessionView project={project(s)} session={s} go={() => {}} />)
  assert.equal(count(html, /<button type="button" class="tn-cell /g), 6)
  assert.equal(count(html, /class="tn-cell[^"]*" data-run="[^"]+" data-decision="[^"]+" aria-pressed="true"/g), 3)
  assert.match(html, /class="tn-cell is-keep is-leader is-picked" data-run="run-3"/)
  assert.match(html, /data-run="run-3"[^>]*>.*?<span class="tn-cell-value mono">0\.0180<\/span><span class="tn-cell-lead">leader<\/span>/)
  assert.match(html, /class="tn-cell is-crash" data-run="run-4"[^>]*aria-label="Attempt 4, CRASH, Run failed, validation_mean_ic —"/)
  assert.match(html, /data-run="run-0"[^>]*aria-label="Baseline, Run succeeded, validation_mean_ic 0\.0100"/)
  for (const [d, n] of [['BASELINE', 1], ['KEEP', 2], ['REVERT', 2], ['CRASH', 1]] as const) assert.match(html, new RegExp(`data-decision="${d}"><svg[\\s\\S]*?data-count="${n}"`))
  assert.doesNotMatch(html, /data-decision="OTHER"><svg/)
  assert.match(html, /5 attempts spent in this Session; 9 executions counted in its research family\. The more attempts, the weaker the best of them is as evidence\./)
  // The ranked table highlights the picks it lists.
  assert.equal(count(html, /<tr class="is-open is-picked"/g), 3)
  assert.match(html, /Picked for the curves and table: 3 of at most 4/)
  // Factor lane with picks: the curves are requested from the read-only comparison (no fetch in a server render).
  assert.match(html, /Loading the published curves/)
  assert.doesNotMatch(html, HIDDEN)
  // Read-only: no grid declaration form and no apply-best control.
  assert.doesNotMatch(html, /<form|<input/)
  assert.doesNotMatch(html, /<button[^>]*>[^<]*(apply|应用)/i)
})

test('the trial spend line and decision words are bilingual', () => {
  setLanguage('zh')
  try {
    const s = session()
    const html = renderToStaticMarkup(<><TrialSpend session={s} shown={6} /><AttemptMatrix attempts={attemptsOf(s)} picks={[]} metric="validation_mean_ic" onToggle={() => {}} /></>)
    assert.match(html, /此会话已花费 5 次尝试；所属研究族共计 9 次执行。尝试越多，其中最好的结果作为证据就越弱。/)
    for (const word of ['基线', '保留', '还原', '崩溃', '最佳']) assert.ok(html.includes(word), word)
  } finally { setLanguage('en') }
  const none = renderToStaticMarkup(<TrialSpend session={{}} shown={0} />)
  assert.match(none, /Core publishes no attempt count for this Session\./)
  // A capped view says how many cells it shows; one attempt is singular.
  assert.match(renderToStaticMarkup(<TrialSpend session={session()} shown={4} />), /4 cells shown\./)
  assert.match(renderToStaticMarkup(<TrialSpend session={{ selectionIntegrity: { candidateTrials: 1 } }} shown={2} />), /1 attempt spent in this Session\. The more/)
})

test('overlaid curves draw only comparable published selection-split points, lettered in sequence order', () => {
  const attempts = attemptsOf(session())
  const drawn = curveAttempts(attempts, ['run-5', 'run-0', 'run-3'])
  const pts = (seed: number): FactorCumulativePoint[] => [
    { timestamp: '2026-01-01', split: 'train', role: 'train', low: 1, middle: 1, high: 1, spread: 1 + seed },
    { timestamp: '2026-02-01', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.1 + seed },
    { timestamp: '2026-02-02', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.2 + seed },
    { timestamp: '2026-03-01', split: 'test', role: 'test', low: 1, middle: 1, high: 1, spread: 9876.5 },
  ]
  const factor = (seed: number) => ({ protocol: { testRole: 'sealed' }, summary: { validation: {} as never, testAudit: null }, points: pts(seed) })
  const comparison: Comparison = { status: 'comparable', runs: drawn.map((a) => ({ id: a.runId } as HistoryRun)), differences: [], runDifferences: [], metrics: [], factors: [factor(0), factor(0.01), factor(0.02)], trialFamilies: null }
  const html = renderToStaticMarkup(<CurveFigure comparison={comparison} drawn={drawn} split="validation" projectId="proj" tr={en} />)
  assert.match(html, /data-letter="A"><strong class="mono">A<\/strong> Baseline \(grey\)/)
  assert.match(html, /data-letter="B"><strong class="mono">B<\/strong> Attempt 3, KEEP \(solid\)/)
  assert.match(html, /data-letter="C"><strong class="mono">C<\/strong> Attempt 5, REVERT \(dashed\)/)
  // Two validation points each; the last published level is quoted, never a test value.
  assert.equal(count(html, /<td class="mono">2<\/td>/g), 3)
  assert.match(html, /<td class="mono">1\.2200<\/td>/)
  assert.doesNotMatch(html, HIDDEN)
  assert.match(html, /href="[^"]*view=compare[^"]*"/)
  const refused = renderToStaticMarkup(<CurveFigure comparison={{ ...comparison, status: 'not-comparable', differences: [{ field: 'datasetId', reason: 'differs', values: [], runs: [1] }] }} drawn={drawn} split="validation" projectId="proj" tr={en} />)
  assert.match(refused, /Core marks these Runs not comparable \(datasetId\), so no curve is overlaid\./)
  assert.doesNotMatch(refused, /<svg/)
})

test('without per-attempt curves the page says so and keeps the run chart', () => {
  const s = session({}, 'portfolio')
  const attempts = attemptsOf(s)
  const html = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={defaultPicks(attempts)} split="validation" factorLane={false} />)
  assert.match(html, /publishes one objective value per attempt and no per-attempt curve/)
  const few = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={['run-4', 'run-3']} split="validation" factorLane />)
  assert.match(few, /Pick two to four finished attempts/)
  const table = renderToStaticMarkup(<AttemptRunChart attempts={attempts} metric="validationMeanNetSharpe" />)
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
