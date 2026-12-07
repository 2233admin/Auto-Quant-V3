import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { METRIC_CATALOGUE } from '../src/metrics/catalogue'
import { FactorAnalysisHistory } from '../src/pages/FactorAnalysisHistory'
import { FactorVersions } from '../src/pages/FactorVersions'
import { comparedWith, experimentSourcesUrl, factorRuns, factorVersions, runHeadline, validationValue, versionOfRun, type ExperimentSources } from '../src/pages/factorVersionsData'
import { endingNotes, foldUnchanged, lineDiff, MAX_LCS_CELLS, splitLines } from '../src/pages/lineDiff'
import { FileDiff, ROW_CAP } from '../src/pages/VersionDiff'

const SRC = resolve(process.cwd(), 'studio-app/src')
const BASE = 'run-20261201T000000000000Z-000000000000'
const R1 = 'run-20261201T010000000000Z-111111111111'
const R2 = 'run-20261201T020000000000Z-222222222222'
const R3 = 'run-20261201T030000000000Z-333333333333'
const OTHER = 'run-20261201T040000000000Z-444444444444'
const PORT = 'run-20261201T050000000000Z-555555555555'
const S1 = 'session-20261201T000000000000Z-aaaaaaaaaaaa'
const SP = 'session-20261201T000000000000Z-bbbbbbbbbbbb'

// Shapes as autoquant/studio.py publishes them: `session` is the whole manifest, `experiments` are ExperimentSummary rows.
const experiment = (sequence: number, verdict: string, runId: string, value: number | null, completedAt: string, hypothesis: string) => ({
  id: `exp-000${sequence}-${runId.slice(-12)}`, sequence, verdict, hypothesis, leaderValue: 0.01, candidateValue: value, improvement: null, runId, completedAt, path: '/x',
})
const pointer = (runId: string, value: number) => ({ runId, value, metric: 'validation_mean_ic', sourceHash: 'f'.repeat(64) })
const run = (id: string, startedAt: string, status: string, value: number | null, kind = 'factor', studyId = 'factor-quality') => ({
  id, status, studyId, subject: { kind, name: 'candidate' }, primaryMetric: kind === 'factor' ? 'validation_mean_ic' : 'validation_net_sharpe', primaryValue: value, startedAt, summary: '',
  history: { primaryMetric: kind === 'factor' ? 'validation_mean_ic' : 'validation_net_sharpe', primaryValue: value },
})

function project(): ProjectSnapshot {
  return {
    id: 'momentum', name: 'Momentum', studies: [
      { id: 'factor-quality', name: 'F', description: '', subjectKind: 'factor', primaryMetric: 'validation_mean_ic', direction: 'maximize' },
      { id: 'book', name: 'P', description: '', subjectKind: 'portfolio', primaryMetric: 'validation_net_sharpe', direction: 'maximize' },
    ],
    runs: [
      run(BASE, '2026-12-01T00:00:00+00:00', 'succeeded', 0.01),
      run(R1, '2026-12-01T01:00:00+00:00', 'succeeded', 0.05),
      run(R2, '2026-12-01T02:00:00+00:00', 'succeeded', 0.02),
      run(R3, '2026-12-01T03:00:00+00:00', 'failed', null),
      run(OTHER, '2026-12-01T04:00:00+00:00', 'succeeded', -0.03),
      run(PORT, '2026-12-01T05:00:00+00:00', 'succeeded', 1.2, 'portfolio', 'book'),
    ],
    sessions: [
      {
        session: { id: S1, studyId: 'factor-quality', status: 'active', createdAt: '2026-12-01T00:30:00+00:00', baseline: pointer(BASE, 0.01), leader: pointer(R1, 0.05) },
        // Listed out of order on purpose: numbering follows evaluation time, not payload order.
        experiments: [
          experiment(3, 'CRASH', R3, null, '2026-12-01T03:05:00+00:00', 'Exercise a crash.'),
          experiment(1, 'KEEP', R1, 0.05, '2026-12-01T01:05:00+00:00', 'Use a 20-bar lookback instead of 10.'),
          experiment(2, 'REVERT', R2, 0.02, '2026-12-01T02:05:00+00:00', 'Smooth the signal.'),
        ],
      },
      { session: { id: SP, studyId: 'book', baseline: pointer(PORT, 1.2), leader: pointer(PORT, 1.2) }, experiments: [experiment(1, 'KEEP', PORT, 1.3, '2026-12-01T05:05:00+00:00', 'Portfolio move.')] },
    ],
    portfolioExplorer: null, rlExplorer: null, bookRiskExplorer: null, eventStudyExplorer: null, bookPathStressExplorer: null, allocationExplorer: null, factorExplorer: null,
  } as unknown as ProjectSnapshot
}

const sources = (role: 'baseline' | 'kept', base: string): ExperimentSources => ({
  kind: 'autoquant-experiment-sources', projectId: 'momentum', sessionId: S1, experimentId: 'e', sequence: 2, verdict: 'REVERT',
  base: { runId: base, sourceHash: 'a', role }, candidate: { runId: R2, sourceHash: 'b' }, files: [], limits: { sideBytes: 1, totalBytes: 1 },
})

// ---------------------------------------------------------------------------------------------- line diff

test('the line diff pairs removals before additions with old and new line numbers', () => {
  const d = lineDiff('a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n')
  assert.deepEqual(d.lines.map((l) => `${l.kind}:${l.oldNo ?? '-'}:${l.newNo ?? '-'}:${l.text}`), ['same:1:1:a', 'del:2:-:b', 'add:-:2:B', 'same:3:3:c', 'same:4:4:d', 'add:-:5:e'])
  assert.equal(d.added, 2)
  assert.equal(d.removed, 1)
  assert.ok(d.exact)
  // A moved line is matched, not shown as a whole-file rewrite.
  const moved = lineDiff('x\ny\nz\n', 'y\nz\nx\n')
  assert.deepEqual(moved.lines.map((l) => l.kind), ['del', 'same', 'same', 'add'])
})

test('line endings and a missing final newline never invent lines, and are reported', () => {
  assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b'])
  assert.deepEqual(splitLines('a\nb'), ['a', 'b'])
  assert.deepEqual(splitLines(''), [])
  assert.deepEqual(lineDiff('SCORE = 2.0', 'SCORE = 2.0\n').lines.map((l) => l.kind), ['same'])
  assert.deepEqual(endingNotes('SCORE = 2.0', 'SCORE = 2.0\n'), ['final-newline-added'])
  assert.deepEqual(endingNotes('a\r\n', 'a\n'), ['line-endings-changed'])
  assert.deepEqual(endingNotes('', 'a'), [])
  // The case Core's diff.patch glues into one line ("-SCORE = 2.0+SCORE = 3.0") stays two lines here.
  assert.deepEqual(lineDiff('SCORE = 2.0', 'SCORE = 3.0').lines.map((l) => `${l.kind}:${l.text}`), ['del:SCORE = 2.0', 'add:SCORE = 3.0'])
  assert.deepEqual(lineDiff('', 'w = 1\n').lines.map((l) => `${l.kind}:${l.newNo}`), ['add:1'])
})

test('a change too long to match line by line falls back to one removed and one added block', () => {
  const side = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 1
  const before = Array.from({ length: side }, (_, i) => `a${i}`).join('\n')
  const after = Array.from({ length: side }, (_, i) => `b${i}`).join('\n')
  const d = lineDiff(`head\n${before}\ntail\n`, `head\n${after}\ntail\n`)
  assert.equal(d.exact, false)
  assert.equal(d.lines[0].kind, 'same')
  assert.equal(d.lines.at(-1)?.kind, 'same')
  assert.deepEqual([...new Set(d.lines.slice(1, -1).map((l) => l.kind))], ['del', 'add'])
  assert.equal(d.removed, side)
  assert.equal(d.added, side)
})

test('unchanged runs fold to three lines of context and keep their lines for unfolding', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`)
  const changed = [...lines]
  changed[49] = 'changed'
  const rows = foldUnchanged(lineDiff(lines.join('\n'), changed.join('\n')).lines)
  assert.deepEqual(rows.map((r) => (r.kind === 'skip' ? `skip${r.lines.length}` : r.kind)), ['skip46', 'same', 'same', 'same', 'del', 'add', 'same', 'same', 'same', 'skip47'])
  const first = rows[0]
  assert.ok(first.kind === 'skip' && first.lines[0].oldNo === 1 && first.lines.at(-1)?.newNo === 46)
  const same = foldUnchanged(lineDiff('a\nb\nc\n', 'a\nb\nc\n').lines)
  assert.deepEqual(same.map((r) => r.kind), ['skip'])
  // Two hidden lines or more are folded; a single one is shown.
  assert.deepEqual(foldUnchanged(lineDiff('x\n1\n2\n3\n4\n5\n6\n7\ny\n', 'X\n1\n2\n3\n4\n5\n6\n7\nY\n').lines).map((r) => r.kind), ['del', 'add', 'same', 'same', 'same', 'same', 'same', 'same', 'same', 'del', 'add'])
})

// ---------------------------------------------------------------------------------------------- data

test('versions are the factor Sessions\' Experiments in evaluation order, numbered from V1, with the leader and baseline marked', () => {
  const set = factorVersions(project())
  assert.equal(set.sessions, 1)
  assert.deepEqual(set.versions.map((v) => `${v.label}:${v.experiment.verdict}:${v.isLeader}`), ['V1:KEEP:true', 'V2:REVERT:false', 'V3:CRASH:false'])
  assert.deepEqual(set.bases, [{ sessionId: S1, runId: BASE, value: 0.01, metric: 'validation_mean_ic', createdAt: '2026-12-01T00:30:00+00:00', isLeader: false }])
  assert.equal(versionOfRun(set, R2)?.kind, 'version')
  assert.equal(versionOfRun(set, BASE)?.kind, 'baseline')
  assert.equal(versionOfRun(set, OTHER), null)
  assert.deepEqual(comparedWith(set, sources('baseline', BASE)), { kind: 'baseline' })
  assert.deepEqual(comparedWith(set, sources('kept', R1)), { kind: 'version', label: 'V1' })
  assert.deepEqual(comparedWith(set, sources('kept', OTHER)), { kind: 'run', runId: OTHER })
  assert.equal(experimentSourcesUrl('momentum', set.versions[1]), `/api/v1/experiment-sources?project=momentum&session=${S1}&experiment=exp-0002-222222222222`)
})

test('only validation-scoped objectives are shown, as Core\'s Run history does', () => {
  assert.equal(validationValue('validation_mean_ic', 0.04), 0.04)
  assert.equal(validationValue('score', 0.04), null)
  assert.equal(validationValue('validation_mean_ic', Number.NaN), null)
  assert.deepEqual(runHeadline({ ...project().runs[1], history: { primaryMetric: 'score', primaryValue: 3 } } as never), { metric: 'score', value: null })
  assert.deepEqual(runHeadline({ ...project().runs[1], history: undefined } as never), { metric: 'validation_mean_ic', value: 0.05 })
  assert.deepEqual(factorRuns(project()).map((r) => r.id), [OTHER, R3, R2, R1, BASE])
})

// ---------------------------------------------------------------------------------------------- panels

const rowsOf = (html: string) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1].replace(/<span class="info"[\s\S]*?<\/span><\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())

test('the Versions panel lists newest first with decision, hypothesis, value and time, and opens the shown version', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorVersions project={project()} shownRunId={R2} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.deepEqual(body, [
    'V3 CRASH Exercise a crash. — 2026-12-01 03:05',
    'V2 Shown REVERT Smooth the signal. +0.0200 2026-12-01 02:05',
    'V1 Leader KEEP Use a 20-bar lookback instead of 10. +0.0500 2026-12-01 01:05',
    'Base Baseline The Run the Session started from +0.0100 2026-12-01 00:30',
  ])
  assert.doesNotMatch(html, /Portfolio move/)
  assert.match(html, /<button type="button" class="linklike fv-pick" aria-pressed="true" translate="no">V2<\/button>/)
  assert.match(html, /<h3 class="h-small fv-detail-h"><span translate="no">V2<\/span> · REVERT/)
  assert.match(html, /Loading the two source texts/)
  assert.match(html, /Its evidence is shown above\./)
  assert.match(html, /Read-only\. Restoring an older version/)
  assert.doesNotMatch(html, />(Restore|Roll back|Rollback|Save as version|Apply)</)
})

test('the Analysis history lists every Factor Run newest first and links each to its result view', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.deepEqual(body, [
    '2026-12-01 04:00 factor-quality succeeded — -0.0300 Show'.replace('-0.0300', '−0.0300'),
    '2026-12-01 03:00 factor-quality failed V3 · CRASH — Show',
    '2026-12-01 02:00 factor-quality succeeded V2 · REVERT +0.0200 Show',
    '2026-12-01 01:00 factor-quality succeeded V1 · KEEP +0.0500 Shown above',
    '2026-12-01 00:00 factor-quality succeeded Session baseline +0.0100 Show',
  ])
  assert.doesNotMatch(html, new RegExp(PORT))
  assert.ok(html.includes(`href="/?view=factor&amp;id=momentum&amp;run=${R2}"`))
  assert.ok(!html.includes(`run=${R1}"`), 'the shown Run has no link to itself')
  assert.match(html, /<tr class="is-selected" aria-current="true">/)
})

test('every numeric column carries its catalogue definition', () => {
  setLanguage('en')
  for (const html of [renderToStaticMarkup(<FactorVersions project={project()} shownRunId={R2} />), renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)]) {
    const heads = [...html.matchAll(/<th scope="col" class="r">([\s\S]*?)<\/th>/g)].map((m) => m[1])
    assert.equal(heads.length, 1)
    for (const head of heads) {
      const id = /data-metric="([A-Za-z0-9]+)"/.exec(head)?.[1]
      assert.equal(id, 'meanRankIc')
      assert.ok(head.includes(METRIC_CATALOGUE.meanRankIc.definition.en))
    }
  }
})

test('the diff draws numbered added and removed lines, folds unchanged runs, caps long files and says why a file is withheld', () => {
  setLanguage('en')
  const before = Array.from({ length: 30 }, (_, i) => `x${i + 1} = ${i}`).join('\n') + '\n'
  const after = before.replace('x15 = 14', 'x15 = 99')
  const html = renderToStaticMarkup(<FileDiff file={{ path: 'factors/candidate.py', kind: 'modified', before, after, beforeBytes: 1, afterBytes: 1, withheld: null }} />)
  assert.match(html, /<tr class="vd-line vd-del"><td class="vd-no">15<\/td><td class="vd-no"><\/td><td class="vd-mark"><span aria-hidden="true">−<\/span><span class="sr-only">removed<\/span><\/td><td class="vd-code">x15 = 14<\/td><\/tr>/)
  assert.match(html, /<tr class="vd-line vd-add"><td class="vd-no"><\/td><td class="vd-no">15<\/td>[\s\S]*?<td class="vd-code">x15 = 99<\/td><\/tr>/)
  assert.match(html, /Show 11 unchanged lines/)
  assert.match(html, /Show 12 unchanged lines/)
  assert.match(html, /<span aria-hidden="true">\+1 −1<\/span>/)
  assert.match(html, /translate="no"/)

  const big = Array.from({ length: ROW_CAP + 50 }, (_, i) => `w${i}`).join('\n') + '\n'
  const added = renderToStaticMarkup(<FileDiff file={{ path: 'factors/new.py', kind: 'added', before: null, after: big, beforeBytes: 0, afterBytes: 1, withheld: null }} />)
  assert.equal([...added.matchAll(/class="vd-line vd-add"/g)].length, ROW_CAP)
  assert.match(added, /Show all 450 rows \(50 more\)/)
  assert.match(added, />added</)

  const withheld = renderToStaticMarkup(<FileDiff file={{ path: 'factors/huge.py', kind: 'modified', before: null, after: null, beforeBytes: 300000, afterBytes: 1, withheld: 'too-large' }} />)
  assert.match(withheld, /larger than the size this route sends/)
  assert.doesNotMatch(withheld, /<table/)
  const ending = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a', after: 'a\n', beforeBytes: 1, afterBytes: 2, withheld: null }} />)
  assert.match(ending, /A final newline was added\./)
})

test('every string of the panels has a Chinese rendering', () => {
  setLanguage('zh')
  try {
    const versions = renderToStaticMarkup(<FactorVersions project={project()} shownRunId={R2} />)
    for (const text of ['版本', '决定', '假设', '评估时间（UTC）', '领先版本', '当前显示', '基线', '保留', '还原', '崩溃', '正在加载两版源代码', '只读']) assert.ok(versions.includes(text), text)
    assert.doesNotMatch(versions, />(Version|Decision|Hypothesis|Leader|Shown|Baseline|Base)</)
    const history = renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)
    for (const text of ['分析历史', '开始时间（UTC）', '研究', '状态', '会话基线', '查看', '已在上方显示', '成功', '失败']) assert.ok(history.includes(text), text)
    assert.doesNotMatch(history, />(Show|Status|Study|Shown above|Session baseline)</)
    const diff = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a\n', after: 'b\n', beforeBytes: 2, afterBytes: 2, withheld: null }} />)
    assert.match(diff, />修改</)
    assert.match(diff, />删除</)
    assert.match(diff, />新增</)
  } finally { setLanguage('en') }
})

test('the Factor page mounts both panels as tabs and the panels stay read-only', () => {
  const page = readFileSync(resolve(SRC, 'pages/Factor.tsx'), 'utf8')
  assert.match(page, /const TAB_IDS = \[[^\]]*'versions', 'analyses'\] as const/)
  assert.match(page, /versions: <FactorVersions project=\{project\} shownRunId=\{study\.run\.id\} \/>/)
  assert.match(page, /analyses: <FactorAnalysisHistory project=\{project\} shownRunId=\{study\.run\.id\} \/>/)
  for (const file of ['FactorVersions.tsx', 'FactorAnalysisHistory.tsx', 'VersionDiff.tsx', 'factorVersionsData.ts', 'lineDiff.ts']) {
    const source = readFileSync(resolve(SRC, 'pages', file), 'utf8')
    assert.doesNotMatch(source, /POST|postJson|useActions|method:/, file)
  }
})
