import assert from 'node:assert/strict'
import './intake.test'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, RunRow } from '../src/api'
import type { Idea } from '../src/actions/ideaApi'
import type { Job } from '../src/actions/types'
import { LoopJobProgress } from '../src/actions/LoopProgress'
import { IdeaVerdict, ideaMetricGroups, ideaVerdict } from '../src/pages/IdeaVerdict'
import { FactorHero } from '../src/pages/GroupReturn'
import { IcByHorizonPlot } from '../src/pages/FactorCharts'
import { studyTestVisible } from '../src/pages/testGate'
import { candidateExpression, expressionSource } from '../src/pages/ideaEditor'
import { ParamGrid, StatusLine, TitleCard } from '../src/components/workbench'
import type { FactorSummary, StrategySummary } from '../src/api'
import { FACTOR_FILTERS, factorMetricLine, factorPoints, filterCounts, LibraryRow, strategyMetricLine } from '../src/library/LibraryCards'
import { factorEntries, strategyEntries } from '../src/library/lanes'
import { Projects } from '../src/pages/Projects'
import { FactorLibrary } from '../src/library/FactorLibrary'
import { StrategyLibrary } from '../src/library/StrategyLibrary'
import { ActionsProvider } from '../src/actions/ActionsContext'
import type { WorkspaceSummary } from '../src/api'
import { SessionRecovery } from '../src/pages/FactorEditorState'
import { parseRoute } from '../src/route'
import { setLanguage, uiTemplate, uiText } from '../src/i18n'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { signedNumber, signRole, formattedSignRole, storedSignConvention, applySignConvention } from '../src/design/signConvention'
import { groupReturnCaption, rankIcCaption, portfolioCaption } from '../src/pages/figureEvidence'
import { SignedValue, ComparisonFigure, StatChips, ActionRow, SignConventionSetting } from '../src/components/workbench'
import { STATE_COPY } from '../src/components/stateCopy'
import { StateCatalogue } from '../src/components/workbench/StateCatalogue'
import { CampaignBlock } from '../src/pages/project/ProjectResearch'

test('the landing and ?view=factors open Factors; ?view=projects is its own page', () => {
  for (const query of ['', '?view=factors']) assert.equal(parseRoute(query).view, 'factors')
  assert.equal(parseRoute('?view=projects').view, 'projects')
})

test('Chinese presentation preserves user names, numerical evidence, commands and canonical verdict states', () => {
  setLanguage('zh')
  try {
    const summary = { validation: { meanRankIc: 0.8086, hacTStatistic: 17.42 }, trials: 12 } as FactorSummary
    const metric = factorMetricLine(summary)
    assert.equal(metric, '验证集秩 IC +0.809 · HAC t 值 17.4 · 试验 12')
    const html = renderToStaticMarkup(<table><tbody><LibraryRow name="Run" badge="Supported" metric={metric} numbers={[]} points={[]} updated={null} href="/?view=factor&id=Run&idea=1" go={() => {}} /></tbody></table>)
    assert.match(html, />Run<\/a>/)
    assert.match(html, /无验证数据/)
    assert.match(html, />支持</)
    assert.match(html, /\+0\.809/)
    assert.equal(ideaVerdict(null, null), 'Could not be tested')
    assert.equal(uiTemplate('Run {0}', ['user-id-Run']), '运行 user-id-Run')
    assert.equal(uiText('aq run ./project --study factor'), 'aq run ./project --study factor')
    assert.equal(uiText('data-identity-Train'), 'data-identity-Train')
  } finally { setLanguage('en') }
  assert.equal(uiText('Run'), 'Run')
  assert.equal(uiText('Each policy carries its own holdings, drift, no-trade decisions, risk repair, turnover and costs.'), 'Each policy carries its own holdings, drift, no-trade decisions, risk repair, turnover and costs.')
})

test('localized UI decodes authored JSX entities without altering interpolation values', () => {
  assert.equal(uiText('policy&apos;s &ldquo;label&rdquo;'), 'policy\'s “label”')
  assert.equal(uiTemplate('Run {0}', ['<&apos;>']), 'Run <&apos;>')
})

test('library filter counts include every verdict and zero-result categories', () => {
  assert.deepEqual(filterCounts(['Supported', 'Supported', 'Inconclusive', 'Could not be tested'], FACTOR_FILTERS, x => x), {
    All: 4, Supported: 2, Inconclusive: 1, 'Not tested': 0, 'Could not be tested': 1,
  })
})

test('Factor row uses the idea name, a single validation metric line, and retained trials', () => {
  const summary = { validation: { meanRankIc: 0.8086, hacTStatistic: 17.42 }, trials: 1 } as FactorSummary
  const metric = factorMetricLine(summary)
  assert.equal(metric, 'Validation rank IC +0.809 · HAC t 17.4 · Trials 1')
  const html = renderToStaticMarkup(<table><tbody><LibraryRow name="Five-day momentum" badge="Supported" metric={metric} numbers={['17.4', 1]} points={[]} updated={null} href="/?view=factor&id=momentum&idea=1" go={() => {}} /></tbody></table>)
  assert.match(html, /Five-day momentum/)
  assert.match(html, /No validation data/)
  assert.match(html, /<td class="library-num">17\.4<\/td><td class="library-num">1<\/td>/)
  assert.match(html, />Not run</)
  assert.doesNotMatch(html, /OHLCV Factor Quality|Across Runs/)
})

test('library sparkline uses the shared two-part test gate', () => {
  for (const audit of [false,true]) for (const role of ['sealed','visible-diagnostic']) {
    const summary = { protocol: { testRole: role }, testAudit: audit, points: [{ split: 'train', value: 1 }, { split: 'validation', value: 1.2 }, { split: 'test', value: 999 }] } as FactorSummary
    assert.equal(factorPoints(summary).some(p => p.value === 999), audit && role === 'visible-diagnostic')
  }
})

test('strategy line preserves net metrics and missing values', () => {
  assert.equal(strategyMetricLine({ net: { totalReturn: -.08265, sharpe: -2.656, maximumDrawdown: -.08016 } } as StrategySummary), 'Net total return -8.27% · Net Sharpe -2.66 · Max drawdown -8.02%')
  assert.equal(strategyMetricLine({ net: null } as StrategySummary), 'No Portfolio Run metrics yet')
})

test('stale recovery exposes exact reason and restart, while read-only supplies a copyable enable command', () => {
  const reason = 'Blocked: Session retained is stale (Installed Harness differs from the Session baseline)'
  const command = "aq studio serve 'D:/tmp/example' --allow-actions --port 8881"
  const stale = renderToStaticMarkup(<SessionRecovery reason={reason} actions command={command} onRestart={() => {}} />)
  assert.match(stale, /Restart session/)
  assert.match(stale, /Installed Harness differs from the Session baseline/)
  assert.match(stale, />Stale session: Installed Harness differs from the Session baseline</, 'the cause is visible, not only a title')
  assert.doesNotMatch(stale, /Candidate is read-only/)
  const off = renderToStaticMarkup(<SessionRecovery reason="Actions are off" actions={false} command={command} onRestart={() => {}} />)
  assert.match(off, /Copy enable command/)
  assert.match(off, /--allow-actions --port 8881/)
  assert.doesNotMatch(off, /Restart session/)
})

const rank = { meanRankIc: 0.12, meanPearsonIc: 0.11, hacTStatistic: 2.5, hacNormalPValue: 0.01, rankHitRate: 0.6, rankIcir: 0.5, rankIcStandardDeviation: 0.2, observations: 30, minimumObservations: 20, sufficient: true }
const testRank = { ...rank, meanRankIc: 876.5432 }
function study(): FactorDiagnostics {
  return {
    run: { id: 'run-one' },
    protocol: { primaryHorizon: 1, testRole: 'visible-diagnostic', semantics: {}, splits: { splits: { validation: { start: '2024-02-01', end: '2024-02-28' } } } },
    summary: { validation: rank, testAudit: testRank },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C'] },
    factorQualification: { available: true, diagnosis: { stage: 'decision-signal-positive', explanation: 'Development diagnosis.' }, claim: { claim: 'decision-signal', outcome: 'forward-return' } },
    quantileEvidence: { status: 'available' },
    quantilePath: { cumulative: { horizon: 1, totalRows: 3, points: [
      { timestamp: '2024-01-01', split: 'train', high: 1, middle: 1, low: 1, spread: 1 },
      { timestamp: '2024-02-01', split: 'validation', high: 1.2, middle: 1.1, low: 0.9, spread: 1.3 },
      { timestamp: '2099-12-31', split: 'test', high: 9876.543, middle: 9876.543, low: 9876.543, spread: 9876.543 },
    ] } },
    spreadSummary: { status: 'available', basis: 'Gross per-bar spread.', splits: [
      { split: 'validation', totalReturn: 0.2, maximumDrawdown: -0.1, sharpePerBar: 0.5, hitRate: 0.6, meanPerBar: 0.01, observations: 30 },
      { split: 'test', totalReturn: 9876.543, observations: 99999 },
    ] },
    horizonProfile: [{ horizon: 1, train: rank, validation: rank, test: testRank }],
  } as FactorDiagnostics
}
const project = { id: 'idea', sessions: [], runs: [] } as unknown as ProjectSnapshot
const run = { id: 'run-one', studyId: 'ohlcv-factor-quality', status: 'succeeded' } as RunRow
const idea = { hypothesis: 'Does this ranking help?', hypothesisSha256: 'question-digest', verdictPolicy: 'factor-idea-development-v1', bindings: [], evidence: { runId: 'run-one', selectionAdjustment: { passes: true } } } as unknown as Idea
const answer = (overrides = {}) => renderToStaticMarkup(<IdeaVerdict project={project} idea={idea} study={study()} run={run} job={null} busy="" {...overrides} />)

const measuredStages = [
  ['inputs-frozen', 'inputs frozen', '输入已冻结'],
  ['judge-started', 'judge started', '评估器已启动'],
  ['panel-built', 'panel built', '数据面板已构建'],
  ['candidate-evaluated', 'candidate evaluated', '候选方案已评估'],
  ['cross-section-applied', 'cross section applied', '截面规则已应用'],
  ['tear-sheet-published', 'tear sheet published', '评估报告已发布'],
  ['judge-exited', 'judge exited', '评估器已退出'],
  ['evidence-validated', 'evidence validated', '证据已验证'],
  ['run-recorded', 'run recorded', '运行已记录'],
] as const

const measuredJob: Job = {
  jobId: 'evaluate-one', actionId: 'experiment.evaluate', project: project.id, status: 'succeeded',
  display: 'aq experiment evaluate', commandHash: 'hash', startedAt: null, endedAt: null,
  stageCounts: { completed: 8, total: 9 },
  stageMode: 'measured', stages: measuredStages.map(([id]) => ({
    id, label: 'wire label, not UI copy', state: id === 'inputs-frozen' ? 'unreported' : 'done',
  })),
  stdoutTail: '', stderrTail: '', truncated: false, exitCode: 0, result: null, createdRefs: { runId: run.id },
}
const loopLine = (job: Job) => renderToStaticMarkup(<LoopJobProgress job={job} now={0} onCancel={() => {}} />)

test('measured stage labels come from IDs; a successful job does not complete an unreported stage', () => {
  try {
    for (const language of ['en', 'zh'] as const) {
      setLanguage(language)
      const zh = language === 'zh'
      const count = zh ? '已完成 8/9 个阶段' : '8/9 stages complete'
      const loop = loopLine(measuredJob)
      for (const [, en, cn] of measuredStages) assert.ok(loop.includes(`>${zh ? cn : en}<`))
      assert.ok(loop.includes(`aria-label="${zh ? '实测阶段' : 'Measured stages'}"`))
      assert.ok(loop.includes(zh ? '本次运行未上报' : 'not reported by this Run'))
      assert.doesNotMatch(loop, /wire label|waiting|等待中/)
      for (const html of [loop, loopLine({ ...measuredJob, status: 'running' }), answer({ job: measuredJob, study: null })]) {
        assert.ok(html.includes(count))
        assert.doesNotMatch(html, /role="progressbar"|[0-9]+%/)
      }
    }
  } finally { setLanguage('en') }
})

test('baseline measurements describe the Run, not completion of the Session command', () => {
  const job: Job = { ...measuredJob, actionId: 'session.start', status: 'running' }
  for (const html of [loopLine(job), answer({ job, busy: 'Running preflight and analysis…' })]) {
    assert.match(html, /data-state="running"/)
    assert.match(html, /Baseline Run: 8\/9 stages complete/)
    assert.doesNotMatch(html, /role="progressbar"/)
  }
  assert.doesNotMatch(loopLine({ ...job, stageCounts: undefined }), /\d+\/\d+ stages complete/)
})

test('unknown measured IDs stay verbatim; whole-action jobs keep their localized planned labels and no stage count', () => {
  setLanguage('zh')
  try {
    const unknown = loopLine({ ...measuredJob, stages: [{ id: 'new-stage-v2', label: 'wire label, not UI copy', state: 'done' }] })
    assert.match(unknown, />new-stage-v2</)
    assert.doesNotMatch(unknown, /wire label/)
    const whole: Job = { ...measuredJob, stageMode: 'whole-action', stages: [{ id: 'split-frozen', label: 'split frozen', state: 'running' }] }
    const loop = loopLine({ ...whole, status: 'running' })
    assert.match(loop, /aria-label="计划阶段"/)
    assert.match(loop, />划分已冻结</)
    assert.match(loop, /这些阶段表示计划路径，不是实测进度/)
    assert.match(loop, /role="progressbar"/)
    assert.doesNotMatch(loop, /aria-valuenow|已完成 \d+\/\d+ 个阶段/)
    assert.match(answer({ job: whole, study: null }), /命令级进度/)
  } finally { setLanguage('en') }
})

test('support requires exact development diagnosis and passing adjustment', () => {
  assert.equal(ideaVerdict(study(), true), 'Supported')
  for (const adjustment of [false, null, undefined]) assert.equal(ideaVerdict(study(), adjustment), 'Inconclusive')
  const s = study(); s.factorQualification.diagnosis!.stage = 'negative'
  assert.equal(ideaVerdict(s, true), 'Inconclusive')
  const html = answer({ idea: { ...idea, evidence: { ...idea.evidence, runId: 'other-run' } } })
  assert.match(html, /Inconclusive/)
  assert.doesNotMatch(html, />Supported</)
})

test('answer metrics remain validation-only even after a published test audit', () => {
  const groups = ideaMetricGroups(study(), project)
  assert.equal(groups.length, 2)
  assert.deepEqual(groups.map(g => g.tiles.length), [6, 6])
  assert.ok(groups.every(g => g.heading.toLowerCase().includes('validation')))
  assert.doesNotMatch(JSON.stringify(groups.map(g => g.tiles.map(t => t.value))), /876\.5432|9876|99999/)
  assert.ok(!groups.flatMap(g => g.tiles).some(t => t.label === 'Trials counted'))
})

test('Chinese labels retain every validation metric and the same sealed-test gate', () => {
  setLanguage('zh')
  try {
    const groups = ideaMetricGroups(study(), project)
    assert.deepEqual(groups.map(g => g.tiles.length), [6, 6])
    assert.ok(groups.every(g => g.heading.includes('验证')))
    assert.doesNotMatch(JSON.stringify(groups.map(g => g.tiles.map(t => t.value))), /876\.5432|9876|99999/)
    const s = study(); s.protocol.testRole = 'sealed'
    const html = renderToStaticMarkup(<FactorHero study={s} />)
    assert.doesNotMatch(html, /876\.5432|9876\.543|2099-12-31/)
  } finally { setLanguage('en') }
})

for (const [label, audit, role] of [
  ['missing audit', false, 'visible-diagnostic'],
  ['non-diagnostic role', true, 'sealed'],
  ['allowed audit', true, 'visible-diagnostic'],
] as const) {
  test(`group chart and Rank IC table/plot gate: ${label}`, () => {
    const s = study(); s.protocol.testRole = role
    if (!audit) delete s.summary.testAudit
    const visible = audit && role === 'visible-diagnostic'
    assert.equal(studyTestVisible(s), visible)
    const group = renderToStaticMarkup(<FactorHero study={s} />)
    assert.equal(group.includes('2099-12-31'), visible)
    assert.equal(group.includes('9876.543'), visible)
    s.quantileEvidence.status = 'unavailable'
    const ic = renderToStaticMarkup(<FactorHero study={s} />)
    assert.match(ic, /Rank IC by horizon and split/)
    assert.equal(ic.includes('876.5432'), visible)
    const plot = renderToStaticMarkup(<IcByHorizonPlot study={s} width={600} height={260} />)
    assert.equal(plot.includes('876.5432'), visible)
  })
}

test('single-asset and missing cumulative quantiles use Rank IC', () => {
  for (const temporal of [false, true]) {
    const s = study()
    if (temporal) s.predictionUniverse.evaluationMode = 'single-asset-temporal'
    else delete s.quantilePath
    const html = renderToStaticMarkup(<FactorHero study={s} />)
    assert.match(html, /Rank IC by horizon and split/)
    assert.doesNotMatch(html, /Group cumulative return/)
  }
})

test('failed, unavailable, pending and untested answers never mount charts or metrics', () => {
  const unsupported = study(); unsupported.factorQualification.available = false
  for (const overrides of [
    { run: { ...run, status: 'failed', summary: 'Missing input.' } },
    { job: { status: 'failed', actionId: 'session.start', result: { error: { message: 'Missing feature.' } } } as Job },
    { study: unsupported }, { busy: 'Running' }, { study: null, run: null },
  ]) {
    const html = answer(overrides)
    assert.doesNotMatch(html, /wb-chart|wb-metrics/)
  }
  assert.match(answer({ job: { status: 'failed', actionId: 'session.start', result: { error: { message: 'Missing feature.' } } } }), /Missing feature/)
})

test('result keeps every action secondary; editor always owns the primary', () => {
  assert.equal((answer().match(/abtn--primary/g) ?? []).length, 0)
  assert.doesNotMatch(answer(), /Declare another trial/)
  assert.match(answer({ onDeclareTrial: () => {} }), /Declare another trial/)
  assert.match(answer(), /<details class="idea-evidence"><summary>Question identity and evidence/)
})

test('result order is selector, actions, status, one-line verdict, chart, metrics, latest values', () => {
  const html = answer()
  const markers = ['idea-run-selector', 'idea-action-chips', 'idea-status', 'wb-verdict', 'wb-chart', 'idea-core-metrics', 'idea-values']
  const positions = markers.map(m => html.indexOf(m))
  assert.ok(positions.every((n, i) => n >= 0 && (!i || n > positions[i - 1])))
  assert.match(html, /Analysis Run/)
  assert.match(html, /Supported · Trial 1/)
  // Without stage timings the status line stops at the outcome word.
  assert.match(html, /<span class="wb-status-text" title="Analysis complete">Analysis complete<\/span>/)
  assert.match(answer({ job: { status: 'succeeded', stages: [] } }), /<span class="wb-status-text" title="Analysis complete">/)
  try {
    setLanguage('zh')
    assert.match(answer(), /<span class="wb-status-text" title="分析完成">分析完成<\/span>/)
  } finally { setLanguage('en') }
  assert.doesNotMatch(html, /<h2 class="idea-conclusion"/)
})

test('history options preserve Run identity and never reuse the latest Supported word', () => {
  const old = { ...run, id: 'older-run' }
  const html = answer({ runs: [run, old] })
  assert.match(html, /value="older-run">older-run · Completed · Trial 1/)
  assert.match(html, /value="run-one" selected="">run-one · Supported · Trial 2/)
})

test('expression adapter round-trips only its exact authored wrapper', () => {
  const expression = 'panel.groupby("asset")["close"].pct_change(5, fill_method=None)'
  const source = expressionSource(expression, '')
  assert.equal(candidateExpression(source), expression)
  assert.equal(expressionSource(candidateExpression(source), source), source)
  const arbitrary = 'import pandas as pd\n# another implementation\ndef compute_factor(panel):\n    return panel.close\n'
  assert.equal(candidateExpression(arbitrary), '')
  assert.equal(expressionSource('', arbitrary), arbitrary)
})

test('locked parameters are read-only inputs and title owns the Factors return link', () => {
  const html = renderToStaticMarkup(<ParamGrid params={[{ label: 'Assets', value: 'A, B' }]} />)
  assert.match(html, /readOnly=""/)
  assert.match(html, /Locked by the Study/)
  assert.match(renderToStaticMarkup(<TitleCard title="Momentum" subtitle="Question" backHref="/" type="Factor" />), /aria-label="Back to Factors"/)
})

test('completed status retains progress; whole-action jobs do not invent stage counts', () => {
  assert.match(renderToStaticMarkup(<StatusLine state="done" text="Analysis complete" percent={100} />), /100%/)
  const html = answer({ job: { status: 'succeeded', stageMode: 'whole-action', stages: [{ state: 'pending' }] } })
  assert.match(html, /Command-level progress/)
  assert.doesNotMatch(html, /0\/1 stages complete/)
})

test('sign formatting includes a glyph, canonical zero, and neutral missing values', () => {
  assert.equal(signedNumber(.12345, 4), '+0.1235')
  assert.equal(signedNumber(-1.25, 2, '%'), '−1.25%')
  for (const v of [0, -0, -.00001]) assert.equal(signedNumber(v, 2), '0.00')
  for (const v of [null, undefined, Infinity, NaN]) assert.equal(signedNumber(v), '—')
  assert.equal(signRole(-2), 'negative'); assert.equal(signRole(2), 'positive'); assert.equal(signRole(0), 'neutral')
  assert.equal(formattedSignRole(signedNumber(-.00001)), 'neutral')
})

test('only explicit focal values receive chromatic roles; HAC and counts stay neutral', () => {
  const neutral = renderToStaticMarkup(<SignedValue value={-2} />)
  assert.doesNotMatch(neutral, /data-sign=/)
  const focal = renderToStaticMarkup(<SignedValue value={-2} focal />)
  assert.match(focal, /data-sign="negative"/); assert.match(focal, /−2.00/)
  const html = renderToStaticMarkup(<StatChips label="Headline" stats={[{ label:'Rank IC',value:'+0.12',signed:true },{ label:'HAC t',value:'2.5' },{ label:'Observations',value:'90' }]} />)
  assert.equal((html.match(/data-sign="positive"/g) ?? []).length, 1)
  assert.match(html, /data-sign-area="verdict-headline"/)
})

test('sign convention safely defaults and applies when browser storage is denied', () => {
  const previousStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const previousDocument=Object.getOwnPropertyDescriptor(globalThis,'document')
  const root={ dataset: {} as Record<string,string> }
  try {
    Object.defineProperty(globalThis,'localStorage',{ configurable:true,get:()=>{throw new Error('denied')} })
    Object.defineProperty(globalThis,'document',{ configurable:true,value:{documentElement:root} })
    assert.equal(storedSignConvention(),'red-up')
    assert.doesNotThrow(()=>applySignConvention('green-up'))
    assert.equal(root.dataset.signConvention,'green-up')
  } finally {
    if(previousStorage)Object.defineProperty(globalThis,'localStorage',previousStorage);else Reflect.deleteProperty(globalThis,'localStorage')
    if(previousDocument)Object.defineProperty(globalThis,'document',previousDocument);else Reflect.deleteProperty(globalThis,'document')
  }
})

test('captions use published validation totals, never cross-split chart endpoints', () => {
  assert.equal(groupReturnCaption(study()), 'Long-short compounds +20.0% over the validation window, before costs.')
  assert.equal(rankIcCaption(study()), 'Mean rank IC is +0.1200 over the validation window at the primary 1-bar horizon.')
  assert.equal(portfolioCaption(-.1234,'validation',false), 'The portfolio returns −12.34% over the validation window, after costs.')
  for(const audit of [false,true])for(const role of ['sealed','visible-diagnostic']){
    const s=study();s.protocol.testRole=role;if(!audit)delete s.summary.testAudit
    const allowed=audit&&role==='visible-diagnostic'
    assert.equal(groupReturnCaption(s,'test').includes('987654.3%'),allowed)
    assert.equal(rankIcCaption(s,'test').includes('876.5432'),allowed)
    if(!allowed){assert.equal(groupReturnCaption(s,'test'),STATE_COPY.hiddenReason);assert.equal(rankIcCaption(s,'test'),STATE_COPY.hiddenReason)}
  }
  assert.equal(portfolioCaption(999,'test',false),STATE_COPY.hiddenReason)
})

test('paired comparisons have neutral direct labels and no dead export', () => {
  const html=renderToStaticMarkup(<ComparisonFigure title="Comparison" subtitle="Validation" label="FIG C" caption="Candidate is lower." baselineLabel="Previous" subjectLabel="Candidate" rows={[{label:'Rank IC',baseline:.2,subject:-.1}]} format={v=>signedNumber(v,4)} />)
  assert.match(html,/\+0.2000/);assert.match(html,/−0.1000/);assert.match(html,/FIG C/)
  assert.doesNotMatch(html,/data-sign=|PNG|figure-export/)
})

test('the catalogue uses one exact state wording and disabled actions show every reason', () => {
  const html=renderToStaticMarkup(<StateCatalogue />)
  for(const key of ['supported','inconclusive','couldNotTest','notTested','stale','staleReason','readOnly','readOnlyReason','hidden','hiddenReason','empty','loading','error','retry'] as const)assert.ok(html.includes(STATE_COPY[key]), key)
  const actions=renderToStaticMarkup(<ActionRow primary={{label:'Run',disabled:true,disabledReason:'No candidate.',showReason:false}} secondary={[{label:'Save',disabled:true,disabledReason:'Nothing changed.'}]} />)
  assert.match(actions,/>No candidate. Nothing changed.<\/p>/)
  const setting=renderToStaticMarkup(<SignConventionSetting readOnly />)
  assert.equal((setting.match(/disabled=""/g) ?? []).length,2)
  assert.match(setting,/Read-only session: actions are off./)
})

test('removed verdict is absent from every Studio source file', () => {
  const source=resolve(process.cwd(),'studio-app/src')
  const visit=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?visit(resolve(dir,e.name)):/\.(tsx?|css)$/.test(e.name)?[resolve(dir,e.name)]:[])
  const removed=['Re','futed'].join('')
  for(const path of visit(source)) assert.ok(!readFileSync(path,'utf8').toLowerCase().includes(removed.toLowerCase()),path)
})

/** The library pages read window.location through the action provider; give the server render a minimal window. */
function withWindow<T>(render: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' }, addEventListener() {}, removeEventListener() {} } })
  try { return render() } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
}

/** The list view is opt-in since cards became the default; these assertions are about list rows. */
function pinListLayout(t: { after: (fn: () => void) => void }) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key === 'aq-studio-factor-layout' ? 'list' : null, setItem() {} } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage') })
}
test('the libraries list research lines: a desk with a Factor Study and a Portfolio Study is in both, each with its own lane’s figures', t => {
  pinListLayout(t)
  const factor = (studyId: string, verdict: string, meanRankIc: number | null = null) => ({ studyId, studyName: studyId, verdict, trials: 3, points: [], updatedAt: null, validation: meanRankIc === null ? null : { meanRankIc, hacTStatistic: 2.54 }, redundancy: null, protocol: {}, testAudit: false, question: '', expression: '' })
  const strategy = (studyId: string, totalReturn: number | null) => ({ studyId, studyName: studyId, state: totalReturn === null ? 'Defined' : 'Backtested', net: totalReturn === null ? null : { totalReturn, sharpe: -2.66, maximumDrawdown: -0.0802 }, points: [], updatedAt: null })
  const base = { valid: true, description: null, diagnostics: 0, counts: {}, studies: [], runCount: 0, latestRunAt: null }
  const projects = [
    { ...base, id: 'momentum', name: 'Momentum factor', library: { factors: [factor('ohlcv-factor-quality', 'Supported', 0.0412)], strategies: [] } },
    { ...base, id: 'desk', name: 'Sample desk', library: { factors: [factor('ohlcv-factor-quality', 'Inconclusive', -0.0313)], strategies: [strategy('ohlcv-portfolio-quality', -0.0827)] } },
    { ...base, id: 'two-lines', name: 'Two lines', library: { factors: [factor('momentum', 'Inconclusive', 0.021), factor('reversal', 'Not tested')], strategies: [] } },
    { ...base, id: 'bare', name: 'Bare project', library: { factors: [], strategies: [] } },
  ]
  const workspace = { projects, source: { scope: 'fixture', rootDir: '.', workspace: null }, diagnostics: [] } as unknown as WorkspaceSummary
  assert.deepEqual(factorEntries(workspace.projects).map(e => `${e.project.id}/${e.factor.studyId}`), ['momentum/ohlcv-factor-quality', 'desk/ohlcv-factor-quality', 'two-lines/momentum', 'two-lines/reversal'])
  assert.deepEqual(strategyEntries(workspace.projects).map(e => `${e.project.id}/${e.strategy.studyId}`), ['desk/ohlcv-portfolio-quality'])
  const render = (node: Parameters<typeof renderToStaticMarkup>[0], routeKey: string) => withWindow(() => renderToStaticMarkup(<ActionsProvider workspace={workspace} routeKey={routeKey} go={() => {}} refresh={() => {}}>{node}</ActionsProvider>))
  const rowOf = (page: string, name: string) => [...page.matchAll(/<tr class="library-row"[\s\S]*?<\/tr>/g)].map(m => m[0]).filter(row => row.includes(`aria-label="${name}"`))
  // One factor row per Factor Study: the desk is listed although it also has a strategy line.
  const factors = render(<FactorLibrary workspace={workspace} go={() => {}} />, 'factors')
  assert.match(factors, /Factors shown: 4/)
  const [deskFactor] = rowOf(factors, 'Sample desk')
  assert.match(deskFactor, /data-state="Inconclusive"/)
  assert.match(deskFactor, /−0\.031/)
  assert.match(deskFactor, /href="\/\?view=factor&amp;id=desk&amp;study=ohlcv-factor-quality&amp;idea=1"/)
  // Two Factor Studies of one Project are two rows, each named by its Study and carrying its own figures.
  const twoLines = rowOf(factors, 'Two lines')
  assert.equal(twoLines.length, 2)
  assert.match(twoLines[0], /data-tag="study"[^>]*>momentum<\/span>[\s\S]*\+0\.021/)
  assert.match(twoLines[1], /data-tag="study"[^>]*>reversal<\/span>[\s\S]*data-state="Not tested"/)
  assert.doesNotMatch(rowOf(factors, 'Momentum factor')[0], /data-tag="study"/)
  assert.equal(rowOf(factors, 'Bare project').length, 0)
  // One strategy row per Portfolio Study: the desk's net figures, linking to the workbench of that Study.
  const strategies = render(<StrategyLibrary workspace={workspace} go={() => {}} />, 'strategies')
  assert.match(strategies, /Strategies shown: 1/)
  const [deskStrategy] = rowOf(strategies, 'Sample desk')
  assert.match(deskStrategy, /data-state="Backtested"/)
  assert.match(deskStrategy, /−8\.27%/)
  assert.match(deskStrategy, /<td class="library-num">-2\.66<\/td>/)
  assert.match(deskStrategy, /href="\/\?view=strategy&amp;id=desk&amp;study=ohlcv-portfolio-quality"/)
  for (const name of ['Momentum factor', 'Two lines', 'Bare project']) assert.equal(rowOf(strategies, name).length, 0, name)
  // The Projects page reports each lane of a row, never one kind for the whole Project.
  const home = render(<Projects workspace={workspace} freshness={<span>fresh</span>} error={null} go={() => {}} />, 'projects')
  const projectRow = (id: string) => new RegExp(`<tr(?:(?!<tr)[\\s\\S])*?id=${id}"[\\s\\S]*?</tr>`).exec(home)?.[0] ?? ''
  assert.match(projectRow('desk'), /<span class="idea-lane" data-lane="factor" data-state="Inconclusive">Factor: Inconclusive<\/span><span class="idea-lane" data-lane="strategy" data-state="Backtested">Strategy: Backtested<\/span>/)
  assert.doesNotMatch(home, /No current Factor conclusion/)
  assert.match(projectRow('two-lines'), /Factor · <span translate="no">momentum<\/span>: Inconclusive[\s\S]*Factor · <span translate="no">reversal<\/span>: Not tested/)
  assert.match(projectRow('bare'), /No factor or strategy line/)
  setLanguage('zh')
  try {
    const zh = render(<Projects workspace={workspace} freshness={<span>fresh</span>} error={null} go={() => {}} />, 'projects')
    assert.match(zh, />因子: 结论不明确<\/span><span class="idea-lane" data-lane="strategy" data-state="Backtested">策略: 已回测<\/span>/)
  } finally { setLanguage('en') }
})

test('project campaigns show completed rounds, reasons and verdict counts', () => {
  const project = {
    id: 'p1',
    sessions: [{
      session: { id: 's1', status: 'active', studyId: 'study' },
      campaigns: [{
        id: 'campaign-1', status: 'budget_exhausted', reason: 'Maximum turn budget reached',
        turnsCompleted: 2, experiments: 2, verdicts: { KEEP: 0, REVERT: 2, CRASH: 0 },
        startedAt: '2026-11-21T14:42:40Z', completedAt: '2026-11-21T14:43:46Z',
      }],
    }],
  } as unknown as ProjectSnapshot
  const html = renderToStaticMarkup(<CampaignBlock project={project} />)
  assert.match(html, /campaign-1/)
  assert.match(html, />s1<\/a>/)
  assert.match(html, /href="#sec-experiments"/)
  assert.match(html, /Budget exhausted/)
  assert.match(html, /Maximum turn budget reached/)
  assert.match(html, /KEEP 0 · REVERT 2 · CRASH 0/)
  const empty = renderToStaticMarkup(<CampaignBlock project={{ sessions: [] } as unknown as ProjectSnapshot} />)
  assert.match(empty, /No Researcher Campaign has completed/)
})

test('loading a finished Run’s evidence is not an analysis in progress, and a finished job never speaks for a new action', () => {
  setLanguage('en')
  const loading = answer({ study: null, loading: true })
  assert.match(loading, /Loading this Run’s evidence…/)
  assert.doesNotMatch(loading, /In progress|Analysis in progress/)
  const done = { ...({} as Job), id: 'job-1', status: 'succeeded', stageMode: 'measured', stages: [], createdRefs: { runId: run.id } } as unknown as Job
  const checking = answer({ job: done, busy: 'Checking the candidate…' })
  assert.match(checking, /Checking the candidate…/)
  assert.doesNotMatch(checking, /stages-list/, 'the finished job’s stages are not shown under a new action')
  const idle = answer({ job: done })
  assert.match(idle, /stages-list/, 'the finished job keeps its stages while nothing else runs')
})

test('with the full report passed in, the result pane renders it and offers AI optimise, versions and PDF export instead of a link away', () => {
  setLanguage('en')
  const full = answer({ sections: <p>FULL REPORT</p> })
  assert.match(full, /<div class="idea-sections" data-measure="sections"><p>FULL REPORT<\/p><\/div>/)
  for (const label of ['AI optimise', 'Versions', 'Export PDF', 'Export JSON']) assert.ok(full.includes(`>${label}<`), label)
  assert.match(full, /<button type="button" class="abtn abtn--quiet">AI optimise<\/button>/, 'AI optimise asks Studio for the OpenAlice hand-off')
  assert.doesNotMatch(full, /view=tuning/)
  assert.doesNotMatch(full, />Tuning</)
  assert.match(full, /href="#tab-versions"/, 'Versions opens the versions tab')
  assert.match(full, /aria-label="Export PDF"/, 'the accessible name matches the visible label')
  assert.doesNotMatch(full, /Open diagnostics/)
  assert.match(answer(), /Open diagnostics/)
  assert.doesNotMatch(answer(), /idea-sections/)
  assert.doesNotMatch(full, />AI fix</, 'a succeeded Run offers no fix')
  // A failed Run offers AI fix, which hands its identifiers and check to OpenAlice.
  const failed = answer({ run: { ...run, status: 'failed', summary: 'Candidate raised an error.', errors: [{ code: 'factor.api' }] } as RunRow, study: null })
  assert.match(failed, /<button type="button" class="abtn abtn--quiet">AI fix<\/button>/)
  setLanguage('zh')
  try { assert.match(answer({ run: { ...run, status: 'failed', summary: 'x' } as RunRow, study: null }), />AI 修复<\/button>/) } finally { setLanguage('en') }
})
