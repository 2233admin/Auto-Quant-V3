import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, WorkspaceSummary } from '../src/api'
import type { ActionsBootstrap, Job } from '../src/actions/types'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { CodeField } from '../src/components/CodeField'
import { codeLines, tokenizeLine } from '../src/components/codeTokens'
import { setLanguage } from '../src/i18n'
import { checkVerdict, runCandidateCheck, type CheckVerdict } from '../src/pages/candidateCheck'
import { CheckBadge, CheckIssue, checkCopy, checkState, verdictLine, type CheckMark } from '../src/pages/CheckBadge'
import { ExpressionHelp } from '../src/pages/ExpressionHelp'
import { FactorEditor } from '../src/pages/FactorEditor'
import { IdeaWorkbench } from '../src/pages/IdeaWorkbench'
import { candidateExpression, EXPRESSION_EXAMPLES, expressionSource, PANEL_COLUMNS } from '../src/pages/ideaEditor'
import { StudyParams, studyParamRows } from '../src/pages/StudyParams'

const SRC = resolve(process.cwd(), 'studio-app/src')
const en = (a: string) => a
const unescape = (html: string) => html.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
const kinds = (line: string, carry: '"""' | "'''" | null = null) => tokenizeLine(line, carry).tokens.map((t) => [t.kind, t.text])

const CANDIDATE = [
  'import pandas as pd',
  '',
  '# 动量因子 (momentum) with a "#" in a comment',
  'def compute_factor(panel: pd.DataFrame) -> pd.Series:',
  '    """Return 20-bar momentum.',
  "    It's causal: no negative shift.",
  '    """',
  "    label = f'mom_{20}' + r\"\\d\" + b'x'",
  '    window = 20 + 0x1F - 1.5e-3 + .25 + 3j',
  '    if window is None or not True:',
  '        return panel.groupby("asset")["close"].pct_change(window, fill_method=None)',
  '    return panel["close"] * 2  # trailing comment',
].join('\n')

test('the tokenizer marks keywords, strings, comments and numbers, and nothing inside strings or names', () => {
  assert.deepEqual(kinds('def f(x1): return None'), [['kw', 'def'], [null, ' f(x1): '], ['kw', 'return'], [null, ' '], ['kw', 'None']])
  assert.deepEqual(kinds('s = "a # not a comment" # real'), [[null, 's = '], ['str', '"a # not a comment"'], [null, ' '], ['com', '# real']])
  assert.deepEqual(kinds("x = rb'\\'' + f\"{y}\""), [[null, 'x = '], ['str', "rb'\\''"], [null, ' + '], ['str', 'f"{y}"']])
  assert.deepEqual(kinds('n = 0x1F + 1_000.5e-3 + .25 + 3j'), [[null, 'n = '], ['num', '0x1F'], [null, ' + '], ['num', '1_000.5e-3'], [null, ' + '], ['num', '.25'], [null, ' + '], ['num', '3j']])
  assert.deepEqual(kinds('panel.close'), [[null, 'panel.close']])
  assert.deepEqual(kinds('format = classify'), [[null, 'format = classify']])
  // A triple-quoted string carries into the next line and closes there.
  const open = tokenizeLine('x = """doc', null)
  assert.equal(open.carry, '"""')
  assert.deepEqual(kinds('still "doc" """ + 1', '"""'), [['str', 'still "doc" """'], [null, ' + '], ['num', '1']])
  assert.equal(tokenizeLine("y = '''a''' # c", null).carry, null)
  // An unterminated single-quoted string ends with its line.
  assert.equal(tokenizeLine('z = "open', null).carry, null)
})

test('highlighting never changes the text: every line round-trips, line breaks split like a textarea', () => {
  const lines = codeLines(CANDIDATE)
  assert.equal(lines.length, CANDIDATE.split('\n').length)
  for (const line of lines) assert.equal(line.tokens.map((t) => t.text).join(''), line.text)
  assert.deepEqual(lines.slice(4, 8).map((l) => l.carry), [null, '"""', '"""', null])
  assert.deepEqual(codeLines('a\r\nb\rc\n').map((l) => l.text), ['a', 'b', 'c', ''])
})

test('the code field is a real labelled textarea with the exact value, a gutter and an aria-hidden highlight layer', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<CodeField label="Candidate source" value={CANDIDATE} onChange={() => {}} />)
  const area = /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(html)
  assert.ok(area)
  assert.match(area[0], /aria-label="Candidate source"/)
  assert.match(area[0], /wrap="off"/)
  assert.doesNotMatch(area[0], /readonly/i)
  assert.equal(unescape(area[1]), CANDIDATE)
  const layer = /<div class="cf-hl" aria-hidden="true"><pre class="cf-hl-code mono" translate="no">([\s\S]*?)<\/pre><\/div>/.exec(html)
  assert.ok(layer, 'highlight layer')
  assert.equal(unescape(layer[1]), `${CANDIDATE}\n`)
  assert.match(layer[1], /<span class="cf-tk-kw">def<\/span>/)
  assert.match(layer[1], /<span class="cf-tk-com"># 动量因子/)
  assert.match(layer[1], /<span class="cf-tk-num">0x1F<\/span>/)
  assert.match(layer[1], /<span class="cf-tk-str">&quot;&quot;&quot;Return 20-bar momentum.<\/span>/)
  const gutter = /<div class="cf-gutter mono" aria-hidden="true"><div class="cf-gutter-in">([\s\S]*?)<\/div><\/div>/.exec(html)
  assert.ok(gutter)
  assert.equal((gutter[1].match(/<span>/g) ?? []).length, 12)
  assert.match(html, /style="--cf-digits:2"/)
  assert.match(html, /Tab inserts 4 spaces/)
  const readOnly = renderToStaticMarkup(<CodeField label="Candidate source" value="x = 1" onChange={() => {}} readOnly />)
  assert.match(readOnly, /<textarea[^>]*readOnly=""/)
  assert.match(readOnly, /class="cf is-readonly"/)
  assert.match(readOnly, />Read-only.</)
})

test('a 500-line file renders every line with a three-digit gutter', () => {
  const body = Array.from({ length: 500 }, (_, i) => (i % 10 === 0 ? `# section ${i}` : `    x${i} = panel["close"].shift(${i % 7}) * ${i}.5 if x is not None else "s${i}"`)).join('\n')
  assert.equal(codeLines(body).length, 500)
  const html = renderToStaticMarkup(<CodeField label="Candidate source" value={body} onChange={() => {}} />)
  assert.match(html, /style="--cf-digits:3"/)
  // IME composition shows the textarea's own text; the hook and its class must stay wired.
  const source = readFileSync(resolve(SRC, 'components/CodeField.tsx'), 'utf8')
  assert.match(source, /onCompositionStart=/)
  assert.match(source, /is-composing/)
})

const rank = { meanRankIc: 0.12, hacTStatistic: 2.5, observations: 30 }
function study(testRole = 'sealed', tearSheet: FactorDiagnostics['tearSheet'] = { schemaVersion: 1, status: 'available', reason: null, quantiles: 5, costModel: { model: 'linear-target-change', baseCostBps: 10, source: 'study' } }): FactorDiagnostics {
  return {
    run: { id: 'run-one', studyId: 'ohlcv-factor-quality' },
    dataset: { id: 'daily-us', version: '3', universe: ['A', 'B', 'C', 'D', 'E', 'F'], timeRange: { start: '2024-01-01T00:00:00Z', end: '2024-12-31T00:00:00Z' }, baseInterval: '1d' },
    factorOutcome: { kind: 'forward-return', label: 'forward close-to-close return', targetSemantics: 'close-t-to-close-t-plus-h-simple-return', scoreDirection: 'higher-factor-predicts-higher-outcome' },
    protocol: { primaryHorizon: 1, horizons: [5, 1, 20], testRole, selectionSplit: 'validation', testEntersSelection: false, semantics: {}, splits: { method: 'dataset-fixed-chronological-60-20-20', candidateDependent: false, targetCrossesBoundary: false, splits: { train: { start: '2024-01-01', end: '2024-07-31', rows: 150, role: 'train' }, validation: { start: '2024-08-01', end: '2024-10-31', rows: 60, role: 'selection' }, test: { start: '2099-11-01', end: '2099-12-31', rows: 60, role: 'test' } }, horizons: {} } },
    summary: { validation: rank, testAudit: rank },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D'] },
    tearSheet,
  } as unknown as FactorDiagnostics
}

test('the parameter panel lists every frozen analysis parameter, one row each, from published values only', () => {
  const rows = studyParamRows(study('visible-diagnostic'), null, en)
  assert.deepEqual(rows.map((r) => r.id), ['window', 'dataset', 'interval', 'universe', 'horizon', 'groups', 'direction', 'cost', 'splits', 'split-train', 'split-validation', 'split-test'])
  const value = Object.fromEntries(rows.map((r) => [r.id, r.value]))
  assert.equal(value.window, '2024-01-01 → 2024-12-31')
  assert.equal(value.dataset, 'daily-us · 3')
  assert.equal(value.interval, '1d')
  assert.equal(rows.find((r) => r.id === 'interval')?.mono, true)
  assert.equal(value.universe, '4 prediction assets · cross-sectional · 6 in the dataset')
  assert.equal(rows.find((r) => r.id === 'universe')?.detail, 'A, B, C, D')
  assert.equal(value.horizon, '1-bar primary · context 5, 20')
  assert.equal(value.groups, '5')
  assert.equal(value.direction, 'Higher value, higher outcome')
  assert.equal(value.cost, '10 bps · linear-target-change')
  assert.equal(value.splits, 'dataset-fixed-chronological-60-20-20 · validation selects · test is a visible diagnostic')
  assert.equal(value['split-test'], '2099-11-01 → 2099-12-31')
  for (const row of rows) {
    assert.ok(row.help.length > 20, row.id)
    assert.match(row.frozen, /^(Frozen by the Study|Fixed by the Study)/, row.id)
  }
  assert.match(rows.find((r) => r.id === 'groups')!.frozen, /chosen when a Study is created \(3, 5 or 10 in the new-idea form\)/)
  assert.match(rows.find((r) => r.id === 'direction')!.help, /no direction switch/)
})

test('the panel keeps the test gate, the tear-sheet states and the pre-Run request', () => {
  const sealed = studyParamRows(study('sealed'), null, en)
  assert.equal(sealed.some((r) => r.id === 'split-test'), false)
  assert.ok(!sealed.some((r) => r.value.includes('2099')), 'sealed test dates never render')
  assert.equal(sealed.find((r) => r.id === 'window')!.value, '2024-01-01 → 2024-12-31')
  // Core publishes the tear sheet's cost model under temporal evaluation too (factor_tearsheet.compute_tearsheet).
  const cost = { model: 'linear-traded-notional-v1', baseCostBps: 10, source: 'strategies/ohlcv-factor-quality/request.json' }
  const temporal = studyParamRows(study('sealed', { schemaVersion: 1, status: 'protocol-unavailable', reason: 'cross-sectional-population-required', quantiles: 3, costModel: cost }), null, en)
  assert.equal(temporal.find((r) => r.id === 'groups')!.value, 'None: temporal evaluation')
  assert.equal(temporal.find((r) => r.id === 'cost')!.value, '10 bps · linear-traded-notional-v1 · unused: no tear sheet under temporal evaluation')
  const temporalNoCost = studyParamRows(study('sealed', { schemaVersion: 1, status: 'protocol-unavailable', reason: 'cross-sectional-population-required', quantiles: 3, costModel: null }), null, en)
  assert.equal(temporalNoCost.find((r) => r.id === 'cost')!.value, 'None: no net line is drawn')
  const notPublished = studyParamRows(study('sealed', { schemaVersion: 1, status: 'not-published', reason: 'not-published-by-this-runs-judge' }), null, en)
  assert.equal(notPublished.find((r) => r.id === 'cost')!.value, 'Not published by this Run')
  const older = studyParamRows({ ...study('sealed'), tearSheet: undefined }, null, en)
  assert.equal(older.find((r) => r.id === 'groups')!.value, 'Not published by this Run')
  assert.equal(older.find((r) => r.id === 'cost')!.value, 'Not published by this Run')
  const noCost = studyParamRows(study('sealed', { schemaVersion: 1, status: 'available', reason: null, quantiles: 3, costModel: null }), null, en)
  assert.equal(noCost.find((r) => r.id === 'cost')!.value, 'None: no net line is drawn')
  const request = studyParamRows(null, { horizon: 5, assets: ['AAPL', 'MSFT'] }, en)
  const byId = Object.fromEntries(request.map((r) => [r.id, r.value]))
  assert.equal(byId.horizon, '5-bar primary')
  assert.equal(byId.universe, '2 prediction assets')
  assert.equal(byId.window, 'Published with a successful Run')
  assert.equal(request.some((r) => r.id.startsWith('split-')), false)
})

test('a bound Study shows its configuration and declaration before a Run without exposing split dates', () => {
  const intake = { study: { id: 'bound-study', factorParameters: { quantiles: 10, scoreDirection: 'higher-factor-predicts-higher-outcome',
    evaluationMode: 'cross-sectional', predictionAssets: ['AA', 'BB'], costModel: null, splitMethod: 'dataset-fixed-chronological-60-20-20',
    selectionAuthority: 'validation-only', testRole: 'visible-audit', crossSection: { method: 'declared-cross-section-v1' as const, winsorize_tail_bps: 500 as const } } },
    dataset: { id: 'bound-bars', version: 'r2', frequency: '1d', timeRange: { start: '2023-06-12', end: '2024-11-29' } } }
  const html = renderToStaticMarkup(<StudyParams study={null} intake={intake} request={{ horizon: 5 }} />)
  for (const text of ['2023-06-12 → 2024-11-29', 'bound-bars · r2', '>1d<', '>10<', 'Higher value, higher outcome', 'No cost model declared', '60% training, 20% validation, 20% test', '5% per side', 'AA, BB']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /Published with a successful Run|data-param="split-test"/)
  const legacy = renderToStaticMarkup(<StudyParams study={study('sealed', { schemaVersion: 1, status: 'not-published', reason: 'legacy' })} intake={intake} />)
  assert.match(legacy, /Not published by this Run/); assert.doesNotMatch(legacy, /bound-bars|5% per side|data-param="split-test"/)
})

test('one prediction asset reads in the singular', () => {
  const single = { ...study('sealed'), predictionUniverse: { evaluationMode: 'single-asset-temporal', predictionAssets: ['SPY'] } } as FactorDiagnostics
  assert.equal(studyParamRows(single, null, en).find((r) => r.id === 'universe')!.value, '1 prediction asset · single-asset temporal · 6 in the dataset')
  assert.equal(studyParamRows(null, { assets: ['SPY'] }, en).find((r) => r.id === 'universe')!.value, '1 prediction asset')
})

test('the bar interval row shows what Core published: a value, "not recorded", or nothing from an older payload', () => {
  const row = (s: FactorDiagnostics | null) => studyParamRows(s, null, en).find((r) => r.id === 'interval')!
  assert.equal(row(study('sealed')).value, '1d')
  const unrecorded = row({ ...study('sealed'), dataset: { ...study('sealed').dataset, baseInterval: null } })
  assert.equal(unrecorded.value, 'Not recorded for this Run’s dataset')
  assert.equal(unrecorded.mono, false)
  const { baseInterval: _omitted, ...olderDataset } = study('sealed').dataset
  assert.equal(row({ ...study('sealed'), dataset: olderDataset }).value, 'Not published by this Run')
  // Before a Run: a successful Run does publish it (a value or "not recorded").
  assert.equal(row(null).value, 'Published with a successful Run')
  assert.doesNotMatch(row(study('sealed')).help, /does not state the bar length/)
})

test('the direction row reads the published score direction and asserts none without it', () => {
  const row = (s: FactorDiagnostics | null) => studyParamRows(s, null, en).find((r) => r.id === 'direction')!
  assert.equal(row(study('sealed')).value, 'Higher value, higher outcome')
  assert.equal(row({ ...study('sealed'), factorOutcome: undefined }).value, 'Not published by this Run')
  assert.equal(row(null).value, 'Published with a successful Run')
  const unknown = { ...study('sealed'), factorOutcome: { ...study('sealed').factorOutcome!, scoreDirection: 'lower-factor-predicts-higher-outcome' } }
  assert.equal(row(unknown).value, 'lower-factor-predicts-higher-outcome')
  for (const s of [study('sealed'), null]) assert.match(row(s).help, /no direction switch/)
})

test('the panel draws a help marker and a lock per row and no control that edits a frozen value', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<StudyParams study={study('visible-diagnostic')} />)
  const rows = (html.match(/<div class="sp-row"/g) ?? []).length
  assert.equal(rows, 12)
  assert.equal((html.match(/class="info-btn"/g) ?? []).length, rows + 1)
  assert.equal((html.match(/class="sp-lock" role="img" aria-label="(Frozen|Fixed) by the Study/g) ?? []).length, rows)
  // Each row group holds exactly one dt and one dd; the lock sits inside the dd, and no value lives only in a title.
  const groups = html.match(/<div class="sp-row"[^>]*>[\s\S]*?<\/dd><\/div>/g) ?? []
  assert.equal(groups.length, rows)
  for (const group of groups) assert.match(group, /^<div class="sp-row"[^>]*><dt>[\s\S]*<\/dt><dd><span class="sp-value[^"]*"[^>]*>[^<]*<\/span><span class="sp-lock"[^>]*>[\s\S]*<\/span><\/dd><\/div>$/)
  assert.doesNotMatch(html, /<dd[^>]* title=/)
  // The asset names are in the Universe row's "?" popover, as text.
  assert.match(html, /data-param="universe"[\s\S]*?<p class="mono" translate="no">A, B, C, D<\/p>/)
  assert.doesNotMatch(html, /<input|<select|<textarea/)
  assert.equal((html.match(/<button/g) ?? []).length, rows + 2, 'only the "?" markers and the Hide toggle')
  assert.match(html, /frozen by Study <span class="mono" translate="no">ohlcv-factor-quality<\/span>/)
  // The source cannot grow an in-place edit control or a direction switch without failing here.
  const source = readFileSync(resolve(SRC, 'pages/StudyParams.tsx'), 'utf8')
  assert.doesNotMatch(source, /<input|<select|onChange|QuantileSelect|setDirection/)
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<StudyParams study={study('sealed')} />)
    for (const word of ['分析参数', '分析窗口', 'K 线周期', '资产范围', '前瞻周期', '分组数', '因子方向', '成本模型', '数据划分', '训练集', '验证集', '由研究冻结']) assert.ok(zh.includes(word), word)
    assert.match(zh, /主周期 1 个周期 · 参考 5, 20/)
    assert.match(zh, /4 项预测资产 · 截面 · 数据集共 6 项/)
    assert.match(zh, /因子值越高，结果越高/)
    const unrecorded = renderToStaticMarkup(<StudyParams study={{ ...study('sealed'), dataset: { ...study('sealed').dataset, baseInterval: null } }} />)
    assert.match(unrecorded, /本次运行的数据集未记录/)
  } finally { setLanguage('en') }
})

const job = (status: Job['status'], result: unknown, stderrTail = ''): Job => ({ jobId: 'j', status, actionId: 'session.check', project: 'p', display: '', commandHash: '', startedAt: null, endedAt: null, stages: [], stdoutTail: '', stderrTail, truncated: false, exitCode: status === 'succeeded' ? 0 : 1, result, createdRefs: {} })

test('a check verdict comes from the recorded result, not the exit code: a failed preflight exits 0 but is not a pass', () => {
  assert.deepEqual(checkVerdict(job('succeeded', { ok: true, data: { status: 'passed', summary: 'All checks passed', errors: [], checks: [] } })), { kind: 'passed', job: 'succeeded', text: 'Preflight passed.', issue: null })
  const failed = checkVerdict(job('succeeded', { ok: true, data: { status: 'failed', summary: 'Preflight failed', errors: [{ code: 'policy.non-finite', message: 'Factor values must be finite' }], checks: [{ id: 'finite', status: 'failed', message: 'not finite' }] } }))
  assert.deepEqual(failed, { kind: 'failed', job: 'succeeded', text: 'Preflight failed', issue: 'Factor values must be finite' })
  assert.equal(checkVerdict(job('succeeded', { data: { status: 'failed', summary: 'Preflight failed', errors: [], checks: [{ id: 'a', status: 'passed', message: 'ok' }, { id: 'b', status: 'failed', message: 'Index does not align' }] } })).issue, 'Index does not align')
  // A job that exits 0 with no readable result (truncated stdout) is neither a pass nor a fail.
  assert.deepEqual(checkVerdict(job('succeeded', null)), { kind: 'unreadable', job: 'succeeded', text: '', issue: null })
})

test('a check that produced no preflight verdict is "did not finish", never a failed check', () => {
  // Core refused before the preflight ran (check.unchanged, session.closed): the reason is kept as a reason.
  const refused = checkVerdict(job('failed', { ok: false, error: { code: 'validation.failed', message: 'Validation failed', issues: [{ code: 'check.unchanged', message: 'Edit the candidate before running its preflight' }] } }, 'line 1\nline 2'))
  assert.deepEqual(refused, { kind: 'not-run', job: 'failed', text: 'line 1\nline 2', issue: 'Edit the candidate before running its preflight' })
  const closed = checkVerdict(job('failed', { ok: false, error: { code: 'validation.failed', message: 'Session is not active' } }))
  assert.equal(closed.kind, 'not-run')
  assert.equal(closed.issue, 'Session is not active')
  for (const status of ['timed-out', 'cancelled'] as const) assert.deepEqual(checkVerdict(job(status, null)), { kind: 'not-run', job: status, text: '', issue: null })
  // Even a stray "failed" status in the result of a job that did not succeed is not Core's verdict.
  assert.equal(checkVerdict(job('timed-out', { data: { status: 'failed', errors: [{ message: 'x' }] } })).kind, 'not-run')

  const mark = (verdict: CheckVerdict): CheckMark => ({ source: 'a', verdict })
  assert.equal(checkState(mark(refused), 'a', false), 'not-run')
  assert.equal(checkState(mark(checkVerdict(job('timed-out', null))), 'a', false), 'not-run')
  assert.equal(checkState(mark(refused), 'b', false), 'stale')

  setLanguage('en')
  const badge = renderToStaticMarkup(<CheckBadge state="not-run" />)
  assert.match(badge, /class="ck ck--not-run" role="status">Check did not finish</)
  assert.doesNotMatch(badge, /Check failed|failed the fixed preflight/)
  const reason = renderToStaticMarkup(<CheckIssue verdict={refused} />)
  assert.match(reason, /<span class="ck-issue-k">Why there is no verdict:<\/span> <span translate="no">Edit the candidate before running its preflight<\/span>/)
  assert.doesNotMatch(reason, /First failing check|role="alert"/)
  assert.match(renderToStaticMarkup(<CheckIssue verdict={checkVerdict(job('timed-out', null))} />), /Why there is no verdict:<\/span> <span>The check timed out.<\/span>/)
  assert.match(renderToStaticMarkup(<CheckIssue verdict={checkVerdict(job('cancelled', null))} />), />The check was cancelled.</)
  assert.equal(renderToStaticMarkup(<CheckIssue verdict={checkVerdict(job('succeeded', null))} />), '')
  assert.equal(verdictLine(refused, en), 'The check did not finish, so there is no verdict. line 1\nline 2')
  assert.match(verdictLine(checkVerdict(job('succeeded', null)), en), /^The check ended without a result Studio could read/)
  setLanguage('zh')
  try {
    assert.match(renderToStaticMarkup(<CheckBadge state="not-run" />), />检查未完成</)
    assert.match(renderToStaticMarkup(<CheckIssue verdict={checkVerdict(job('timed-out', null))} />), /没有结论的原因：<\/span> <span>检查超时。</)
  } finally { setLanguage('en') }
})

test('the validation badge describes only the text it checked, with its meaning behind a focusable "?"', () => {
  const passed: CheckMark = { source: 'a', verdict: { kind: 'passed', job: 'succeeded', text: 'Preflight passed.', issue: null } }
  const failed: CheckMark = { source: 'a', verdict: { kind: 'failed', job: 'succeeded', text: 'Preflight failed', issue: 'Factor values must be finite' } }
  assert.equal(checkState(null, 'a', false), 'none')
  assert.equal(checkState(passed, 'a', true), 'running')
  assert.equal(checkState(passed, 'a', false), 'passed')
  assert.equal(checkState(failed, 'a', false), 'failed')
  assert.equal(checkState(failed, 'a edited', false), 'stale')
  assert.equal(checkState({ source: 'a', verdict: { kind: 'unreadable', job: 'succeeded', text: '', issue: null } }, 'a', false), 'unreadable')
  setLanguage('en')
  const badge = renderToStaticMarkup(<CheckBadge state="failed" />)
  assert.match(badge, /class="ck ck--failed" role="status">Check failed</)
  // The explanation is in an Info popover (a button), not only in a title on a span that cannot take focus.
  assert.doesNotMatch(badge, /title=/)
  assert.match(badge, /<button type="button" class="info-btn"[^>]*aria-label="What this check state means"/)
  assert.match(badge, /Preflight failed\. The saved file hash matched after the check\./)
  for (const state of ['none', 'stale', 'unreadable', 'not-run', 'passed', 'running'] as const) {
    assert.ok(renderToStaticMarkup(<CheckBadge state={state} />).includes(`<p>${checkCopy(state, en)[1]}</p>`), state)
  }
  assert.match(renderToStaticMarkup(<CheckIssue verdict={failed.verdict} />), /role="alert"><span class="ck-issue-k">First failing check:<\/span> <span translate="no">Factor values must be finite<\/span>/)
  assert.equal(renderToStaticMarkup(<CheckIssue verdict={{ ...failed.verdict, issue: null }} />), '')
  assert.equal(renderToStaticMarkup(<CheckIssue verdict={passed.verdict} />), '')
  setLanguage('zh')
  try {
    assert.match(renderToStaticMarkup(<CheckBadge state="passed" />), />检查通过</)
    assert.match(renderToStaticMarkup(<CheckBadge state="stale" />), />需要检查</)
  } finally { setLanguage('en') }
})

/** Studio's routes for one session.check, answered in memory: the job ends with `final`, then the candidate re-read returns `diskSha256`. */
async function withCheckServer<T>(final: Job | (() => Job), diskSha256: string | (() => string), run: () => Promise<T>): Promise<{ value: T; calls: string[] }> {
  const calls: string[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: (fn: () => void) => setTimeout(fn, 0), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url === '/api/v1/actions/preview') {
      const { params } = JSON.parse(String(init?.body))
      assert.deepEqual(params, { session: 's' })
      return reply({ actionId: 'session.check', project: 'p', params, commandHash: 'h' })
    }
    if (url === '/api/v1/actions') return reply({ jobId: 'j' })
    if (url === '/api/v1/jobs/j') return reply(typeof final === 'function' ? final() : final)
    if (url.startsWith('/api/v1/candidate?')) return reply({ path: 'factors/candidate.py', source: 'x', sha256: typeof diskSha256 === 'function' ? diskSha256() : diskSha256, bytes: 1, editable: true })
    throw new Error(`unexpected ${url}`)
  }) as typeof fetch
  try {
    return { value: await run(), calls }
  } finally {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else delete (globalThis as { window?: unknown }).window
  }
}

test('a check is attributed to the editor text only when the file still has the sha256 the editor holds', async () => {
  const bootstrap = { enabled: true, token: 't', tokenHeader: 'X-Token', catalog: '' } as ActionsBootstrap
  const passedJob = job('succeeded', { ok: true, data: { status: 'passed', summary: 'ok', errors: [], checks: [] } })
  const same = await withCheckServer(passedJob, 'sha-a', () => runCandidateCheck(bootstrap, 'p', 's', 'sha-a'))
  assert.equal(same.value.sameFile, true)
  assert.equal(same.value.verdict.kind, 'passed')
  // The candidate is read again after the job, not before.
  assert.match(same.calls[same.calls.length - 1], /^GET \/api\/v1\/candidate\?project=p&session=s$/)
  // An agent rewrote the file: Core checked other bytes, so its pass cannot vouch for the text in the field.
  const other = await withCheckServer(passedJob, 'sha-b', () => runCandidateCheck(bootstrap, 'p', 's', 'sha-a'))
  assert.equal(other.value.sameFile, false)

  // Both editors record a mark only on a match; the Factor editor raises its conflict state otherwise.
  const factor = readFileSync(resolve(SRC, 'pages/FactorEditor.tsx'), 'utf8')
  assert.match(factor, /if \(!sameFile\) \{\s*setMark\(null\)\s*setConflict\(true\)[\s\S]*?return false\s*\}\s*setMark\(\{ source: draft, verdict \}\)/)
  assert.match(factor, /const saveForCheck = async \(\): Promise<string \| null> => \(dirty \? save\(\) : doc\?\.sha256 \?\? null\)/)
  assert.doesNotMatch(factor, /callers save first/)
  const idea = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(idea, /runCandidateCheck\(b, project\.id, sessionId, saved\.sha256\)/)
  assert.match(idea, /setMark\(sameFile \? \{ source, verdict \} : null\)/)
})

test('a post-check hash match cannot detect a temporary replacement restored before the re-read', async () => {
  const bootstrap: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Token', catalog: '' }
  const saved = 'sha-a'
  let disk = 'sha-b' // An external writer replaced A after the editor saved it.
  let checked: string | undefined
  const finish = () => {
    checked = disk
    const result = job('succeeded', { data: { status: disk === saved ? 'passed' : 'failed' } })
    disk = saved
    return result
  }
  const { value } = await withCheckServer(finish, () => disk, () => runCandidateCheck(bootstrap, 'p', 's', saved))
  assert.equal(checked, 'sha-b')
  assert.equal(value.verdict.kind, 'failed')
  assert.equal(value.sameFile, true)
})

test('both editors draw the badge, the inline line and the chip from the shared verdict mapping', () => {
  const factor = readFileSync(resolve(SRC, 'pages/FactorEditor.tsx'), 'utf8')
  assert.match(factor, /\{doc && editable && <CheckBadge state=\{checked\} \/>\}/)
  assert.match(factor, /\(checked === 'failed' \|\| checked === 'not-run'\) && <CheckIssue verdict=\{mark\.verdict\} \/>/)
  const idea = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(idea, /\{checked \? checkCopy\(checked\.kind, tr\)\[0\] :/)
  assert.match(idea, /\{checked && <CheckIssue verdict=\{checked\} \/>\}/)
  assert.doesNotMatch(idea, /'Check failed'/)
  for (const file of ['pages/FactorEditor.tsx', 'pages/IdeaWorkbench.tsx']) {
    const source = readFileSync(resolve(SRC, file), 'utf8')
    assert.match(source, /runCandidateCheck\(/, file)
    assert.doesNotMatch(source, /\bverdict\.ok\b|\bchecked\.ok\b|\.readable\b/, file)
  }
  // The exit-code-only helper is gone, so no page can read a failed preflight as a pass.
  assert.doesNotMatch(readFileSync(resolve(SRC, 'actions/candidateApi.ts'), 'utf8'), /runCheck|CheckOutcome/)
  // The chip colours each no-verdict state apart from a failed one.
  assert.match(readFileSync(resolve(SRC, 'pages/ideas.css'), 'utf8'), /\.idea-check-chip\.is-not-run, \.idea-check-chip\.is-unreadable \{ color: var\(--warn\)/)
})

test('the formula reference is built from the expression adapter and its examples round-trip through it', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<ExpressionHelp />)
  assert.match(html, /aria-label="Expression reference"/)
  assert.ok(unescape(html).includes(expressionSource('<expression>', '')), 'shows the exact wrapper')
  assert.ok(html.includes(PANEL_COLUMNS.join(', ')))
  for (const example of EXPRESSION_EXAMPLES) {
    assert.ok(unescape(html).includes(example), example)
    assert.equal(candidateExpression(expressionSource(example, '')), example)
  }
  assert.match(html, /Nothing else is predefined/)
  const ideaSource = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(ideaSource, /\{!advanced && <ExpressionHelp \/>\}/)
})

function withWindow<T>(render: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '', port: '' }, addEventListener() {}, removeEventListener() {} } })
  try { return render() } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
}

test('the Factor editor card shows the parameter panel in place of the old chip summary', () => {
  setLanguage('en')
  const workspace = { projects: [] } as unknown as WorkspaceSummary
  const project = { id: 'p', name: 'P', sessions: [], runs: [], studies: [] } as unknown as ProjectSnapshot
  const html = withWindow(() => renderToStaticMarkup(
    <ActionsProvider workspace={workspace} routeKey="factor" go={() => {}} refresh={() => {}}><FactorEditor project={project} study={study('sealed')} /></ActionsProvider>,
  ))
  assert.match(html, /<h3 class="sp-title"[^>]*>Analysis parameters<\/h3>/)
  assert.equal((html.match(/<div class="sp-row"/g) ?? []).length, 11)
  assert.doesNotMatch(html, /wb-chiprow/)
  assert.doesNotMatch(html, /2099-/)
})

test('both editors quote the selected Session ledger, including zero candidate attempts', () => {
  const selected = study()
  for (const [candidateTrials, uniqueSourceTrials] of [[0, 1], [7, 8]]) {
    const project = {
      id: 'p', name: 'P', description: 'Question', runs: [], studies: [],
      sessions: [
        { id: 'other', studyId: 'other-study', selectionIntegrity: { candidateTrials: 90 } },
        { id: 'selected', studyId: selected.run.studyId, status: 'active', selectionIntegrity: {
          candidateTrials, researchFamily: { totalExecutions: 12, uniqueSourceTrials },
        } },
      ],
    } as unknown as ProjectSnapshot
    for (const editor of [<FactorEditor project={project} study={selected} />, <IdeaWorkbench project={project} />]) {
      const html = withWindow(() => renderToStaticMarkup(<ActionsProvider workspace={{ projects: [] } as unknown as WorkspaceSummary} routeKey="editor" go={() => {}} refresh={() => {}}>{editor}</ActionsProvider>))
      assert.ok(html.includes(`Session candidate attempts (excluding baseline): ${candidateTrials} · Distinct family sources (including baseline): ${uniqueSourceTrials}`))
    }
  }
})

test('compact parameters show window, horizon, groups, direction and universe as a grid and fold the rest', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<StudyParams compact study={study('visible-diagnostic')} />)
  const [grid, more] = html.split('<details class="sp-more">')
  assert.match(html, /<section class="sp sp--compact"/)
  assert.deepEqual([...grid.matchAll(/data-param="([^"]+)"/g)].map(m => m[1]), ['window', 'universe', 'horizon', 'groups', 'direction'])
  assert.match(more, /<summary>More parameters<\/summary>/)
  for (const id of ['dataset', 'interval', 'cost', 'splits']) assert.match(more, new RegExp(`data-param="${id}"`))
  // The default list is unchanged: every row in one list, nothing folded.
  assert.doesNotMatch(renderToStaticMarkup(<StudyParams study={study('visible-diagnostic')} />), /sp-more|sp--compact/)
})
