import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { METRIC_CATALOGUE } from '../src/metrics/catalogue'
import { FactorAnalysisHistory, RunCurve } from '../src/pages/FactorAnalysisHistory'
import type { HistoryRun } from '../src/library/runHistoryApi'
import { runPoints } from '../src/library/runColumns'
import { FactorVersions } from '../src/pages/FactorVersions'
import { comparedWith, experimentSourcesUrl, factorRuns, factorVersions, otherFactorStudies, runHeadline, validationValue, valueColumn, versionOfRun, type ExperimentSources } from '../src/pages/factorVersionsData'
import { endingNotes, foldUnchanged, lineDiff, MAX_LCS_CELLS, rowKey, splitLines } from '../src/pages/lineDiff'
import { FileDiff, ROW_CAP } from '../src/pages/VersionDiff'

const SRC = resolve(process.cwd(), 'studio-app/src')
const BASE = 'run-20261201T000000000000Z-000000000000'
const R1 = 'run-20261201T010000000000Z-111111111111'
const R2 = 'run-20261201T020000000000Z-222222222222'
const R3 = 'run-20261201T030000000000Z-333333333333'
const OTHER = 'run-20261201T040000000000Z-444444444444'
const PORT = 'run-20261201T050000000000Z-555555555555'
const MBASE = 'run-20261201T060000000000Z-666666666666'
const M1 = 'run-20261201T070000000000Z-777777777777'
const S1 = 'session-20261201T000000000000Z-aaaaaaaaaaaa'
const SP = 'session-20261201T000000000000Z-bbbbbbbbbbbb'
const SM = 'session-20261201T060000000000Z-cccccccccccc'
const SQ = 'session-20261201T080000000000Z-dddddddddddd'

// Shapes as autoquant/studio.py publishes them: `session` is the whole manifest, `experiments` are ExperimentSummary rows.
const experiment = (sequence: number, verdict: string, runId: string, value: number | null, completedAt: string, hypothesis: string) => ({
  id: `exp-000${sequence}-${runId.slice(-12)}`, sequence, verdict, hypothesis, leaderValue: 0.01, candidateValue: value, improvement: null, runId, completedAt, path: '/x',
})
const pointer = (runId: string, value: number, metric = 'validation_mean_ic') => ({ runId, value, metric, sourceHash: 'f'.repeat(64) })
const run = (id: string, startedAt: string, status: string, value: number | null, kind = 'factor', studyId = 'factor-quality', metric = kind === 'factor' ? 'validation_mean_ic' : 'validation_net_sharpe') => ({
  id, status, studyId, subject: { kind, name: 'candidate' }, primaryMetric: metric, primaryValue: value, startedAt, summary: '',
  history: { primaryMetric: metric, primaryValue: value },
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

/** A second factor Study on another objective, as sample-research-desk has (candidate-factor and portfolio-factor), evaluated after the first. */
function twoFactorStudies(): ProjectSnapshot {
  const p = project()
  return {
    ...p,
    studies: [...p.studies, { id: 'factor-momentum', name: 'M', description: '', subjectKind: 'factor', primaryMetric: 'validation_net_sharpe', direction: 'maximize' }],
    runs: [...p.runs, run(MBASE, '2026-12-01T06:00:00+00:00', 'succeeded', 0.9, 'factor', 'factor-momentum', 'validation_net_sharpe'), run(M1, '2026-12-01T07:00:00+00:00', 'succeeded', 1.1, 'factor', 'factor-momentum', 'validation_net_sharpe')],
    sessions: [
      ...p.sessions,
      {
        session: { id: SM, studyId: 'factor-momentum', status: 'active', createdAt: '2026-12-01T06:30:00+00:00', baseline: pointer(MBASE, 0.9, 'validation_net_sharpe'), leader: pointer(M1, 1.1, 'validation_net_sharpe') },
        experiments: [experiment(1, 'KEEP', M1, 1.1, '2026-12-01T07:05:00+00:00', 'Momentum move.')],
      },
    ],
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
  // The last line gains a terminator: same text, changed ending, never an extra empty line.
  assert.deepEqual(lineDiff('SCORE = 2.0', 'SCORE = 2.0\n').lines.map((l) => `${l.kind}:${JSON.stringify(l.ending)}`), ['eol:{"before":"","after":"\\n"}'])
  assert.deepEqual(endingNotes('SCORE = 2.0', 'SCORE = 2.0\n'), ['final-newline-added'])
  assert.deepEqual(endingNotes('a\r\n', 'a\n'), ['line-endings-changed'])
  assert.deepEqual(endingNotes('', 'a'), [])
  // The case Core's diff.patch glues into one line ("-SCORE = 2.0+SCORE = 3.0") stays two lines here.
  assert.deepEqual(lineDiff('SCORE = 2.0', 'SCORE = 3.0').lines.map((l) => `${l.kind}:${l.text}`), ['del:SCORE = 2.0', 'add:SCORE = 3.0'])
  assert.deepEqual(lineDiff('', 'w = 1\n').lines.map((l) => `${l.kind}:${l.newNo}`), ['add:1'])
})

test('CR is a terminator throughout a source file, including empty lines and the last line', () => {
  const before = 'x = 1\ry = 2\r'
  const after = 'x = 1\ny = 2\n'
  const diff = lineDiff(before, after)
  assert.deepEqual([diff.added, diff.removed, diff.endings], [0, 0, 2])
  assert.deepEqual(diff.lines.map(l => [l.kind, l.text, l.oldNo, l.newNo, l.ending]), [
    ['eol', 'x = 1', 1, 1, { before: '\r', after: '\n' }],
    ['eol', 'y = 2', 2, 2, { before: '\r', after: '\n' }],
  ])
  assert.deepEqual(endingNotes(before, after, diff), ['line-endings-changed'])
  assert.deepEqual(splitLines('\rA\r\n\nB\rC'), ['', 'A', '', 'B', 'C'])
  assert.deepEqual(endingNotes('x', 'x\r'), ['final-newline-added'])
  assert.deepEqual(endingNotes('x\r', 'x'), ['final-newline-removed'])
})

test('a change confined to some line endings of a file with mixed endings is marked on those lines and noted', () => {
  for (const [before, after] of [['a\r\nb\r\n', 'a\r\nb\n'], ['a\r\nb\n', 'a\r\nb\r\n'], ['a\r\nb\nc\n', 'a\nb\r\nc\n']]) {
    const d = lineDiff(before, after)
    assert.equal(d.added + d.removed, 0, before)
    assert.ok(d.endings > 0, before)
    assert.ok(d.lines.some((l) => l.kind === 'eol'), before)
    assert.deepEqual(endingNotes(before, after), ['line-endings-changed'], before)
  }
  assert.deepEqual(lineDiff('a\r\nb\r\n', 'a\r\nb\n').lines.map((l) => l.kind), ['same', 'eol'])
  // An ending that moved between lines while another line changed is still reported.
  assert.deepEqual(endingNotes('a\r\nb\nc\n', 'a\nb\r\nX\n'), ['line-endings-changed'])
  assert.deepEqual(endingNotes('a\nb\n', 'a\nB\n'), [])
})

test('a file changed only in its line endings is reported as such, not as unchanged or as modified with nothing marked', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a\r\nb\r\n', after: 'a\r\nb\n', beforeBytes: 6, afterBytes: 5, withheld: null }} />)
  assert.match(html, /<span class="vd-kind small">line endings changed<\/span>/)
  assert.match(html, /· 1 line endings changed/)
  assert.match(html, /Line ending styles differ\./)
  assert.match(html, /<tr class="vd-line vd-eol"><td class="vd-no">2<\/td><td class="vd-no">2<\/td><td class="vd-mark"><span aria-hidden="true">↵<\/span><span class="sr-only">line ending changed<\/span><\/td><td class="vd-code">b<span class="vd-ending">CRLF → LF<\/span><\/td><\/tr>/)
  assert.doesNotMatch(html, /unchanged lines/)
  const final = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a', after: 'a\n', beforeBytes: 1, afterBytes: 2, withheld: null }} />)
  assert.match(final, /A final newline was added\./)
  assert.match(final, /<span class="vd-ending">no newline → LF<\/span>/)
  const real = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a\n', after: 'b\n', beforeBytes: 2, afterBytes: 2, withheld: null }} />)
  assert.match(real, /<span class="vd-kind small">modified<\/span>/)
})

test('several thousand lines with mixed endings and no final newline diff exactly and quickly', () => {
  const lines = Array.from({ length: 6000 }, (_, i) => `value_${i} = ${i}`)
  const join = (rows: string[]) => rows.map((line, i) => line + (i === rows.length - 1 ? '' : i % 3 === 0 ? '\r\n' : '\n')).join('')
  const before = join(lines)
  const changed = [...lines]
  changed[3000] = 'value_3000 = -1'
  const after = join(changed).replace('value_10 = 10\n', 'value_10 = 10\r\n')
  const started = performance.now()
  const d = lineDiff(before, after)
  const rows = foldUnchanged(d.lines)
  const elapsed = performance.now() - started
  assert.ok(d.exact)
  assert.deepEqual([d.added, d.removed, d.endings], [1, 1, 1])
  assert.equal(d.lines.length, 6001)
  assert.equal(d.lines.at(-1)?.newNo, 6000)
  assert.deepEqual(endingNotes(before, after, d), ['line-endings-changed'])
  assert.ok(rows.length < 30, `${rows.length} rows`)
  assert.ok(elapsed < 1000, `${elapsed} ms`)
  // Changes at both ends leave a middle too large to match: one removed and one added block, still fast.
  const far = [...lines]
  far[1] = 'first'
  far[5998] = 'last'
  const wide = performance.now()
  const block = lineDiff(before, join(far))
  assert.equal(block.exact, false)
  assert.ok(performance.now() - wide < 1000)
})

test('every drawn row has its own key, so focus can move to the first row a control revealed', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `l${i}`)
  const changed = [...lines]
  changed[20] = 'X'
  const rows = foldUnchanged(lineDiff(lines.join('\n') + '\n', (changed.join('\n') + '\n').replace('l5\n', 'l5\r\n')).lines)
  assert.deepEqual(rows.map((r) => r.kind).filter((k) => k !== 'same'), ['skip', 'eol', 'skip', 'del', 'add', 'skip'])
  const skips = rows.flatMap((row, index) => (row.kind === 'skip' ? [{ row, index }] : []))
  const opened = rows.flatMap((row, index) => (row.kind === 'skip' ? row.lines.map((line) => rowKey(line, index)) : [rowKey(row, index)]))
  assert.equal(new Set(opened).size, opened.length)
  const first = skips[0]
  assert.ok(first.row.kind === 'skip')
  assert.equal(rowKey(first.row.lines[0], first.index), '1:1')
  const source = readFileSync(resolve(SRC, 'pages/VersionDiff.tsx'), 'utf8')
  // Both controls that remove themselves name the row that takes focus.
  assert.equal([...source.matchAll(/setRevealed\(rowKey\(/g)].length, 2)
  assert.match(source, /target\.current\?\.focus\(\)/)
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
  const set = factorVersions(project(), 'factor-quality')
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

test('versions are numbered within one factor Study, never across the Project\'s factor Studies', () => {
  const p = twoFactorStudies()
  const quality = factorVersions(p, 'factor-quality')
  const momentum = factorVersions(p, 'factor-momentum')
  assert.deepEqual(quality.versions.map((v) => `${v.label}:${v.experiment.runId}`), [`V1:${R1}`, `V2:${R2}`, `V3:${R3}`])
  assert.deepEqual(momentum.versions.map((v) => `${v.label}:${v.experiment.runId}`), [`V1:${M1}`])
  assert.deepEqual([quality.sessions, momentum.sessions], [1, 1])
  assert.deepEqual(momentum.bases.map((b) => b.runId), [MBASE])
  assert.equal(versionOfRun(quality, M1), null)
  assert.deepEqual(factorVersions(p, 'book'), { versions: [], bases: [], sessions: 0 })
  assert.deepEqual(otherFactorStudies(p, 'factor-quality').map((o) => `${o.id}:${o.run?.id}`), [`factor-momentum:${M1}`])
  assert.deepEqual(otherFactorStudies(project(), 'factor-quality'), [])
})

test('switching Studies offers the newest successful Run or no evidence link', () => {
  const p = twoFactorStudies()
  p.runs.find(r => r.id === M1)!.status = 'failed'
  assert.equal(otherFactorStudies(p, 'factor-quality')[0].run?.id, MBASE)
  p.runs.find(r => r.id === MBASE)!.status = 'failed'
  assert.equal(otherFactorStudies(p, 'factor-quality')[0].run, null)
})

test('a value column is headed by one metric only when every row is measured in it', () => {
  assert.deepEqual(valueColumn('validation_mean_ic', ['validation_mean_ic', 'validation_mean_ic']), { metric: 'validation_mean_ic', perRow: false })
  assert.deepEqual(valueColumn('validation_mean_ic', []), { metric: 'validation_mean_ic', perRow: false })
  // The declared objective heads the column even when the oldest row is something else, and then every row names its own.
  assert.deepEqual(valueColumn('validation_mean_ic', ['validation_net_sharpe', 'validation_mean_ic']), { metric: null, perRow: true })
  assert.deepEqual(valueColumn(null, ['validation_net_sharpe', 'validation_net_sharpe']), { metric: 'validation_net_sharpe', perRow: false })
  assert.deepEqual(valueColumn(null, ['validation_net_sharpe', 'validation_mean_ic']), { metric: null, perRow: true })
  assert.deepEqual(valueColumn(undefined, []), { metric: null, perRow: false })
})

// ---------------------------------------------------------------------------------------------- panels

const rowsOf = (html: string) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1].replace(/<span class="info"[\s\S]*?<\/span><\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())

test('the Versions panel lists newest first with decision, hypothesis, value and time, and opens the shown version', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorVersions project={project()} studyId="factor-quality" shownRunId={R2} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.deepEqual(body, [
    'V3 CRASH Exercise a crash. — 2026-12-01 03:05',
    'V2 Shown REVERT Smooth the signal. +0.0200 2026-12-01 02:05',
    'V1 Leader KEEP Use a 20-bar lookback instead of 10. +0.0500 2026-12-01 01:05',
    // The baseline was not evaluated at this time: the Session was created then.
    'Base Baseline The Run the Session started from +0.0100 Session created 2026-12-01 00:30',
  ])
  assert.match(html, /<th scope="col">Time \(UTC\)<\/th>/)
  assert.doesNotMatch(html, /Evaluated \(UTC\)/)
  assert.match(html, /Versions of Study factor-quality/)
  assert.doesNotMatch(html, /other factor Stud/)
  assert.doesNotMatch(html, /Portfolio move/)
  assert.match(html, /<button type="button" class="linklike fv-pick" aria-pressed="true" translate="no">V2<\/button>/)
  assert.match(html, /<h3 class="h-small fv-detail-h"><span translate="no">V2<\/span> · REVERT/)
  assert.match(html, /Loading the two source texts/)
  assert.match(html, /Its evidence is shown above\./)
  assert.doesNotMatch(html, />(Restore|Roll back|Rollback|Save as version|Apply)</)
})

test('the Versions tab shows the shown Run\'s Study only, names it, and points to the other factor Studies', () => {
  setLanguage('en')
  const p = twoFactorStudies()
  // The shown Run is the baseline, so the default selection is the newest version of this Study, not the newer one of the other Study.
  const html = renderToStaticMarkup(<FactorVersions project={p} studyId="factor-quality" shownRunId={BASE} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.deepEqual(body.map((row) => row.split(' ')[0]), ['V3', 'V2', 'V1', 'Base'])
  assert.doesNotMatch(html, /Momentum move/)
  assert.match(html, /<h3 class="h-small fv-detail-h"><span translate="no">V3<\/span> · CRASH/)
  assert.match(html, /Factor diagnostics require a successful Run\./)
  assert.ok(!html.includes(`href="/?view=factor&amp;id=momentum&amp;run=${R3}"`))
  const successDetail = renderToStaticMarkup(<FactorVersions project={p} studyId="factor-momentum" shownRunId={MBASE} />)
  assert.ok(successDetail.includes(`href="/?view=factor&amp;id=momentum&amp;run=${M1}">Show its evidence</a>`))
  assert.match(html, /Versions of Study factor-quality/)
  assert.match(html, /This Project has one other factor Study; it numbers its own versions\./)
  assert.ok(html.includes(`<a href="/?view=factor&amp;id=momentum&amp;run=${M1}" translate="no">factor-momentum</a>`))
  assert.equal(/data-metric="([A-Za-z0-9]+)"/.exec(html.slice(html.indexOf('<thead>')))?.[1], 'meanRankIc')
  const other = renderToStaticMarkup(<FactorVersions project={p} studyId="factor-momentum" shownRunId={M1} />)
  assert.deepEqual(rowsOf(other.slice(other.indexOf('<tbody>'), other.indexOf('</tbody>'))).map((row) => row.split(' ')[0]), ['V1', 'Base'])
  assert.doesNotMatch(other, /Smooth the signal/)
  assert.equal(/data-metric="([A-Za-z0-9]+)"/.exec(other.slice(other.indexOf('<thead>')))?.[1], 'netSharpe')
  const empty = renderToStaticMarkup(<FactorVersions project={{ ...p, sessions: [] }} studyId="factor-momentum" shownRunId={M1} />)
  assert.match(empty, /No Session of Study factor-momentum has evaluated a candidate yet\./)
})

test('Sessions of one Study on different objectives get a generic value head and name their metric on each row', () => {
  setLanguage('en')
  const p = project()
  // A second Session of the same Study id, started under a Study hash that declared another objective.
  p.sessions.push({ session: { id: SQ, studyId: 'factor-quality', status: 'active', createdAt: '2026-12-01T08:00:00+00:00', baseline: pointer(OTHER, 0.5, 'validation_net_sharpe'), leader: pointer(OTHER, 0.5, 'validation_net_sharpe') }, experiments: [] } as never)
  const html = renderToStaticMarkup(<FactorVersions project={p} studyId="factor-quality" shownRunId={R2} />)
  assert.equal(/data-metric="([A-Za-z0-9]+)"/.exec(html.slice(html.indexOf('<thead>'), html.indexOf('</thead>')))?.[1], 'primaryObjective')
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.ok(body[1].includes(`+0.0200 ${METRIC_CATALOGUE.meanRankIc.label.en}`), body[1])
  assert.ok(body.at(-1)?.includes(`+0.5000 ${METRIC_CATALOGUE.netSharpe.label.en}`), body.at(-1))
})

test('the Analysis history numbers versions within each Study and names each row\'s metric when Studies differ', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorAnalysisHistory project={twoFactorStudies()} shownRunId={R1} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.equal(body[0], `2026-12-01 07:00 factor-momentum succeeded V1 · KEEP +1.1000 ${METRIC_CATALOGUE.netSharpe.label.en} Show`)
  assert.equal(body[1], `2026-12-01 06:00 factor-momentum succeeded Session baseline +0.9000 ${METRIC_CATALOGUE.netSharpe.label.en} Show`)
  assert.ok(body.some((row) => row.startsWith(`2026-12-01 02:00 factor-quality succeeded V2 · REVERT +0.0200 ${METRIC_CATALOGUE.meanRankIc.label.en}`)))
  assert.equal(/data-metric="([A-Za-z0-9]+)"/.exec(html.slice(html.indexOf('<thead>'), html.indexOf('</thead>')))?.[1], 'primaryObjective')
})

test('the Analysis history lists every Factor Run newest first and links only successful Runs to diagnostics', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)
  const body = rowsOf(html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')))
  assert.deepEqual(body, [
    '2026-12-01 04:00 factor-quality succeeded Not evaluated in a Session -0.0300 Show'.replace('-0.0300', '−0.0300'),
    '2026-12-01 03:00 factor-quality failed V3 · CRASH — Factor diagnostics require a successful Run.',
    '2026-12-01 02:00 factor-quality succeeded V2 · REVERT +0.0200 Show',
    '2026-12-01 01:00 factor-quality succeeded V1 · KEEP +0.0500 Shown above',
    '2026-12-01 00:00 factor-quality succeeded Session baseline +0.0100 Show',
  ])
  assert.doesNotMatch(html, new RegExp(PORT))
  assert.ok(html.includes(`href="/?view=factor&amp;id=momentum&amp;run=${R2}"`))
  assert.ok(!html.includes(`href="/?view=factor&amp;id=momentum&amp;run=${R3}"`), 'a failed Run has no diagnostics link')
  assert.ok(!html.includes(`run=${R1}"`), 'the shown Run has no link to itself')
  assert.match(html, /<tr class="is-selected" aria-current="true">/)
})

test('every numeric column carries its catalogue definition', () => {
  setLanguage('en')
  for (const html of [renderToStaticMarkup(<FactorVersions project={project()} studyId="factor-quality" shownRunId={R2} />), renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)]) {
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
  // The count is read as a sentence, not only through an aria-label on a plain span.
  assert.match(html, /<span class="vd-count small mono"><span aria-hidden="true">\+1 −1<\/span><span class="sr-only">1 lines added, 1 lines removed<\/span><\/span>/)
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
    const versions = renderToStaticMarkup(<FactorVersions project={twoFactorStudies()} studyId="factor-quality" shownRunId={R2} />)
    for (const text of ['研究 factor-quality 的版本', '决定', '假设', '时间（UTC）', '会话创建于', '领先版本', '当前显示', '基线', '保留', '还原', '崩溃', '正在加载两版源代码', '本项目还有 1 个其他因子研究']) assert.ok(versions.includes(text), text)
    assert.doesNotMatch(versions, />(Version|Decision|Hypothesis|Leader|Shown|Baseline|Base|Time \(UTC\)|Session created)</)
    const history = renderToStaticMarkup(<FactorAnalysisHistory project={twoFactorStudies()} shownRunId={R1} />)
    assert.match(history, /只有成功的运行才有因子诊断。/)
    for (const text of ['分析历史', '开始时间（UTC）', '研究', '状态', '会话基线', '查看', '已在上方显示', '成功', '失败', '未在会话中评估', '平均秩 IC', '净夏普']) assert.ok(history.includes(text), text)
    assert.doesNotMatch(history, />(Show|Status|Study|Shown above|Session baseline|Not evaluated in a Session|Mean rank IC|Net Sharpe)</)
    const diff = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a\n', after: 'b\n', beforeBytes: 2, afterBytes: 2, withheld: null }} />)
    assert.match(diff, />修改</)
    assert.match(diff, />删除</)
    assert.match(diff, />新增</)
    const endings = renderToStaticMarkup(<FileDiff file={{ path: 'f.py', kind: 'modified', before: 'a', after: 'a\r\n', beforeBytes: 1, afterBytes: 3, withheld: null }} />)
    for (const text of ['换行符改动', '无换行符 → CRLF', '新增 0 行，删除 0 行']) assert.ok(endings.includes(text), text)
  } finally { setLanguage('en') }
})

test('the Factor page mounts both panels as tabs and the panels stay read-only', () => {
  const page = readFileSync(resolve(SRC, 'pages/Factor.tsx'), 'utf8')
  assert.match(page, /const TAB_IDS = \[[^\]]*'versions', 'analyses'\] as const/)
  // Section anchors open the tab that holds them, as every other Factor section does.
  assert.match(page, /'sec-versions': 'versions'/)
  assert.match(page, /'sec-analyses': 'analyses'/)
  // The Versions tab shows the Study of the Run the page is showing.
  assert.match(page, /versions: <FactorVersions project=\{project\} studyId=\{study\.run\.studyId\} shownRunId=\{study\.run\.id\} \/>/)
  assert.match(page, /analyses: <FactorAnalysisHistory project=\{project\} shownRunId=\{study\.run\.id\} \/>/)
  // Both scroll boxes hold .sr-only text (captions, header cells, diff row marks), so each is its containing block (workbench.css, .wb-pane-body).
  const css = readFileSync(resolve(SRC, 'pages/versions.css'), 'utf8')
  for (const box of ['.fv-wrap', '.vd-scroll']) assert.match(css, new RegExp(`^\\${box} \\{[^}]*position: relative;[^}]*overflow: auto;`, 'm'), box)
  for (const file of ['FactorVersions.tsx', 'FactorAnalysisHistory.tsx', 'VersionDiff.tsx', 'factorVersionsData.ts', 'lineDiff.ts']) {
    const source = readFileSync(resolve(SRC, 'pages', file), 'utf8')
    assert.doesNotMatch(source, /POST|postJson|useActions|method:/, file)
  }
})

test('the Analysis history draws the compact curve of each Run from this Project history, test points only when audited', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorAnalysisHistory project={project()} shownRunId={R1} />)
  assert.match(html.slice(html.indexOf('<thead>'), html.indexOf('</thead>')), /<th scope="col" class="fv-curve">Curve<\/th>/)
  // Before the history answers, the cell stays empty rather than claiming there is no curve.
  assert.match(html, /<td class="fv-curve"><\/td>/)
  const growth = [{ split: 'train', value: 1 }, { split: 'validation', value: 1.02 }, { split: 'test', value: 0.9 }]
  const row = (testAuditVisible: boolean) => ({ id: 'run-a', curveKind: 'long-short-growth', points: growth, testAuditVisible }) as unknown as HistoryRun
  assert.match(renderToStaticMarkup(<RunCurve row={row(false)} loading={false} />), /<svg class="library-spark"[^>]*data-curve="long-short-growth"/)
  assert.deepEqual([runPoints(row(false)).length, runPoints(row(true)).length], [2, 3])
  assert.equal(renderToStaticMarkup(<RunCurve row={undefined} loading={false} />), '<span class="faint">—</span>')
  assert.equal(renderToStaticMarkup(<RunCurve row={row(false)} loading />), '')
  // The Project page asks Core for its own Runs only.
  const source = readFileSync(resolve(SRC, 'library/runHistoryApi.ts'), 'utf8')
  assert.match(source, /&project=\$\{encodeURIComponent\(project\)\}/)
  assert.match(readFileSync(resolve(SRC, 'pages/FactorAnalysisHistory.tsx'), 'utf8'), /useHistory\([^)]*, project\.id\)/)
})
