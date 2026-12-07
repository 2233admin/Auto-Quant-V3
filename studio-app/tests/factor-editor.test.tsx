import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { performance } from 'node:perf_hooks'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, WorkspaceSummary } from '../src/api'
import type { Job } from '../src/actions/types'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { CodeField } from '../src/components/CodeField'
import { codeLines, tokenizeLine } from '../src/components/codeTokens'
import { setLanguage } from '../src/i18n'
import { checkVerdict } from '../src/pages/candidateCheck'
import { CheckBadge, CheckIssue, checkState, type CheckMark } from '../src/pages/CheckBadge'
import { ExpressionHelp } from '../src/pages/ExpressionHelp'
import { FactorEditor } from '../src/pages/FactorEditor'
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

test('a 500-line file stays fast: tokenizing and a full render are bounded', () => {
  const body = Array.from({ length: 500 }, (_, i) => (i % 10 === 0 ? `# section ${i}` : `    x${i} = panel["close"].shift(${i % 7}) * ${i}.5 if x is not None else "s${i}"`)).join('\n')
  codeLines(body)
  let t = performance.now()
  for (let i = 0; i < 20; i++) codeLines(body)
  const tokenizeMs = (performance.now() - t) / 20
  t = performance.now()
  const html = renderToStaticMarkup(<CodeField label="Candidate source" value={body} onChange={() => {}} />)
  const renderMs = performance.now() - t
  console.log(`codefield-500-lines tokenize=${tokenizeMs.toFixed(2)}ms render=${renderMs.toFixed(2)}ms`)
  assert.match(html, /style="--cf-digits:3"/)
  assert.ok(tokenizeMs < 25, `tokenize ${tokenizeMs}ms`)
  assert.ok(renderMs < 250, `render ${renderMs}ms`)
})

const rank = { meanRankIc: 0.12, hacTStatistic: 2.5, observations: 30 }
function study(testRole = 'sealed', tearSheet: FactorDiagnostics['tearSheet'] = { schemaVersion: 1, status: 'available', reason: null, quantiles: 5, costModel: { model: 'linear-target-change', baseCostBps: 10, source: 'study' } }): FactorDiagnostics {
  return {
    run: { id: 'run-one', studyId: 'ohlcv-factor-quality' },
    dataset: { id: 'daily-us', version: '3', universe: ['A', 'B', 'C', 'D', 'E', 'F'], timeRange: { start: '2024-01-01T00:00:00Z', end: '2024-12-31T00:00:00Z' } },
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
  assert.equal(value.interval, 'Not published by this Run')
  assert.equal(value.universe, '4 prediction assets · cross-sectional · 6 in the dataset')
  assert.equal(rows.find((r) => r.id === 'universe')?.title, 'A, B, C, D')
  assert.equal(value.horizon, '1-bar primary · context 5, 20')
  assert.equal(value.groups, '5')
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
  const temporal = studyParamRows(study('sealed', { schemaVersion: 1, status: 'protocol-unavailable', reason: 'temporal' }), null, en)
  assert.equal(temporal.find((r) => r.id === 'groups')!.value, 'None: temporal evaluation')
  assert.equal(temporal.find((r) => r.id === 'cost')!.value, 'Not published by this Run')
  const older = studyParamRows({ ...study('sealed'), tearSheet: undefined }, null, en)
  assert.equal(older.find((r) => r.id === 'groups')!.value, 'Not published by this Run')
  const noCost = studyParamRows(study('sealed', { schemaVersion: 1, status: 'available', reason: null, quantiles: 3, costModel: null }), null, en)
  assert.equal(noCost.find((r) => r.id === 'cost')!.value, 'None: no net line is drawn')
  const request = studyParamRows(null, { horizon: 5, assets: ['AAPL', 'MSFT'] }, en)
  const byId = Object.fromEntries(request.map((r) => [r.id, r.value]))
  assert.equal(byId.horizon, '5-bar primary')
  assert.equal(byId.universe, '2 prediction assets')
  assert.equal(byId.window, 'Published with a successful Run')
  assert.equal(request.some((r) => r.id.startsWith('split-')), false)
})

test('the panel draws a help marker and a lock per row and no control that edits a frozen value', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<StudyParams study={study('visible-diagnostic')} />)
  const rows = (html.match(/<div class="sp-row"/g) ?? []).length
  assert.equal(rows, 12)
  assert.equal((html.match(/class="info-btn"/g) ?? []).length, rows + 1)
  assert.equal((html.match(/class="sp-lock" role="img" aria-label="(Frozen|Fixed) by the Study/g) ?? []).length, rows)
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
  } finally { setLanguage('en') }
})

const job = (status: Job['status'], result: unknown, stderrTail = ''): Job => ({ jobId: 'j', status, actionId: 'session.check', project: 'p', display: '', commandHash: '', startedAt: null, endedAt: null, stages: [], stdoutTail: '', stderrTail, truncated: false, exitCode: status === 'succeeded' ? 0 : 1, result, createdRefs: {} })

test('a check verdict comes from the recorded result, not the exit code: a failed preflight exits 0 but is not a pass', () => {
  assert.deepEqual(checkVerdict(job('succeeded', { ok: true, data: { status: 'passed', summary: 'All checks passed', errors: [], checks: [] } })), { ok: true, text: 'Preflight passed.', issue: null, readable: true })
  const failed = checkVerdict(job('succeeded', { ok: true, data: { status: 'failed', summary: 'Preflight failed', errors: [{ code: 'policy.non-finite', message: 'Factor values must be finite' }], checks: [{ id: 'finite', status: 'failed', message: 'not finite' }] } }))
  assert.deepEqual(failed, { ok: false, text: 'Preflight failed', issue: 'Factor values must be finite', readable: true })
  assert.equal(checkVerdict(job('succeeded', { data: { status: 'failed', summary: 'Preflight failed', errors: [], checks: [{ id: 'a', status: 'passed', message: 'ok' }, { id: 'b', status: 'failed', message: 'Index does not align' }] } })).issue, 'Index does not align')
  assert.deepEqual(checkVerdict(job('succeeded', null)), { ok: false, text: '', issue: null, readable: false })
  const refused = checkVerdict(job('failed', { ok: false, error: { code: 'validation.failed', message: 'Validation failed', issues: [{ code: 'check.unchanged', message: 'Edit the candidate before running its preflight' }] } }, 'line 1\nline 2'))
  assert.deepEqual(refused, { ok: false, text: 'line 1\nline 2', issue: 'Edit the candidate before running its preflight', readable: true })
  assert.equal(checkVerdict(job('timed-out', null)).text, 'Preflight timed-out.')
})

test('the validation badge describes only the text it checked and shows the first failing message inline', () => {
  const passed: CheckMark = { source: 'a', verdict: { ok: true, text: 'Preflight passed.', issue: null, readable: true } }
  const failed: CheckMark = { source: 'a', verdict: { ok: false, text: 'Preflight failed', issue: 'Factor values must be finite', readable: true } }
  assert.equal(checkState(null, 'a', false), 'none')
  assert.equal(checkState(passed, 'a', true), 'running')
  assert.equal(checkState(passed, 'a', false), 'passed')
  assert.equal(checkState(failed, 'a', false), 'failed')
  assert.equal(checkState(failed, 'a edited', false), 'stale')
  assert.equal(checkState({ source: 'a', verdict: { ok: false, text: '', issue: null, readable: false } }, 'a', false), 'unreadable')
  setLanguage('en')
  assert.match(renderToStaticMarkup(<CheckBadge state="failed" />), /class="ck ck--failed" role="status" title="This exact source failed[^"]*">Check failed</)
  assert.match(renderToStaticMarkup(<CheckIssue issue="Factor values must be finite" />), /role="alert"><span class="ck-issue-k">First failing check:<\/span> <span translate="no">Factor values must be finite<\/span>/)
  assert.equal(renderToStaticMarkup(<CheckIssue issue={null} />), '')
  setLanguage('zh')
  try {
    assert.match(renderToStaticMarkup(<CheckBadge state="passed" />), />检查通过</)
    assert.match(renderToStaticMarkup(<CheckBadge state="stale" />), />需要检查</)
  } finally { setLanguage('en') }
  // Both editor pages read checks through the verdict, never through the exit-code-only helper.
  for (const file of ['pages/FactorEditor.tsx', 'pages/IdeaWorkbench.tsx']) {
    const source = readFileSync(resolve(SRC, file), 'utf8')
    assert.match(source, /runCandidateCheck\(/, file)
    assert.doesNotMatch(source, /\brunCheck\(/, file)
  }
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
  assert.match(ideaSource, /<StudyParams study=\{evidence\}/)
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
