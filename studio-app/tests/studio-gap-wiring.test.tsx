import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, RunRow } from '../src/api'
import { ActionHttpError } from '../src/actions/client'
import { getCandidate, type CandidateDoc } from '../src/actions/candidateApi'
import { setLanguage, uiValue } from '../src/i18n'
import { AnalysisParameters, PreviewWindow } from '../src/pages/AnalysisParameters'
import { FactorParamEditor } from '../src/pages/FactorParamEditor'
import {
  closeInput, frozenParams, inputClose, paramProblem, quantileChoices, suggestVariantId, utcWindow, validVariantId, variantChanges, windowDifference,
} from '../src/pages/factorVariant'
import { defaultAnalysis } from '../src/pages/ideaEditor'
import { boundRunReason, candidateRead, readCandidate } from '../src/pages/IdeaWorkbench'
import { QuantileSelect } from '../src/pages/QuantileSelect'

const SRC = resolve(process.cwd(), 'studio-app/src')
const source = (path: string) => readFileSync(resolve(SRC, path), 'utf8')

// ------------------------------------------------------------------ 1. the window on intraday packages

const hourly = (start: string, end: string, baseInterval = '1h') => ({
  dataset: { timeRange: { start, end }, baseInterval }, protocol: { primaryHorizon: 1 }, predictionUniverse: { predictionAssets: ['BTC', 'ETH'] },
}) as unknown as FactorDiagnostics
const rows = [{ id: 'window', label: 'Analysis window', help: 'h', frozen: '', value: '' }] as unknown as Parameters<typeof FactorParamEditor>[0]['rows']

test('a timestamped intraday Study edits its window as UTC closes and sends them as Core instants', () => {
  setLanguage('en')
  const study = hourly('2024-01-02T00:00:00Z', '2024-03-01T23:00:00Z')
  assert.equal(utcWindow(study.dataset), true)
  assert.equal(utcWindow(hourly('2024-01-02T00:00:00Z', '2024-03-01T00:00:00Z', '1d').dataset), false, 'a daily package keeps the date picker')
  assert.equal(utcWindow(hourly('2024-01-02', '2024-03-01').dataset), false)
  const frozen = frozenParams(study)
  assert.deepEqual([frozen.start, frozen.end], ['2024-01-02T00:00:00Z', '2024-03-01T23:00:00Z'])
  assert.deepEqual([frozenParams(hourly('2024-01-02T00:00:00Z', '2024-03-01T00:00:00Z', '1d')).start], ['2024-01-02'])
  // The datetime-local control shows minutes; its value goes back with seconds and Z.
  assert.equal(closeInput('2024-01-02T09:30:00.123Z'), '2024-01-02T09:30')
  assert.equal(inputClose('2024-01-05T09:30'), '2024-01-05T09:30:00Z')
  assert.equal(inputClose('2024-01-05T09:30:15'), '2024-01-05T09:30:15Z')
  assert.equal(inputClose(''), '')
  const edited = { ...frozen, start: inputClose('2024-01-05T09:30') }
  assert.deepEqual(variantChanges(frozen, edited), { window: { start: '2024-01-05T09:30:00Z' } })
  assert.equal(paramProblem(edited), null)
  assert.equal(paramProblem({ ...frozen, start: '2024-03-02T00:00:00Z' }), 'Enter both window bounds as UTC date and time, start before end.')
  assert.equal(paramProblem({ ...frozen, end: '2024-03-01' }), 'Enter both window bounds as UTC date and time, start before end.')
  assert.equal(paramProblem({ ...frozen, start: '2024-01-01', end: '2024-02-01' }), null, 'date windows keep their own rule')
  // An instant never puts ':' or 'T' into the suggested Project id.
  const id = suggestVariantId('btc-desk', { window: { end: '2024-03-01T23:00:00Z' } })
  assert.equal(id, 'btc-desk-w240301')
  assert.ok(validVariantId(id, 'btc-desk'))

  const editor = (support?: Parameters<typeof FactorParamEditor>[0]['support']) => renderToStaticMarkup(<FactorParamEditor rows={rows} frozen={frozen} value={frozen} onChange={() => {}}
    horizons={[1]} quantiles={[3]} universe={['BTC', 'ETH']} groupsReason={null} support={support} />)
  const html = editor({ windowSupported: { supported: true, reason: null } })
  assert.match(html, /<input type="datetime-local" aria-label="Analysis window start \(UTC\)" max="2024-03-01T23:00" value="2024-01-02T00:00"\/>/)
  assert.match(html, /<input type="datetime-local" aria-label="Analysis window end \(UTC\)" min="2024-01-02T00:00" value="2024-03-01T23:00"\/>/)
  assert.match(html, /<span class="small muted" translate="no">UTC<\/span>/)
  assert.doesNotMatch(html, /disabled/)
  const daily = frozenParams(hourly('2024-01-02', '2024-03-01', '1d'))
  assert.match(renderToStaticMarkup(<FactorParamEditor rows={rows} frozen={daily} value={daily} onChange={() => {}} horizons={[1]} quantiles={[3]} universe={[]} groupsReason={null} />),
    /<input type="date" aria-label="Analysis window start" max="2024-03-01" value="2024-01-02"\/>/)
  setLanguage('zh')
  try {
    assert.match(editor(), /aria-label="分析区间起点（UTC）"/)
    assert.equal(paramProblem({ ...frozen, end: '2024-03-01' }), '请以 UTC 日期和时间填写区间两端，起点早于终点。')
  } finally { setLanguage('en') }
})

test('the variant dialog shows the requested and effective windows only when they differ', () => {
  setLanguage('en')
  const effective = { start: '2024-01-02T01:00:00Z', end: '2024-03-01T23:00:00Z' }
  assert.equal(windowDifference({ requestedWindow: { ...effective }, effectiveWindow: effective }), null)
  assert.equal(windowDifference({ requestedWindow: { start: '2024-01-02T00:00:00Z' } }), null, 'no effective window published')
  assert.deepEqual(windowDifference({ requestedWindow: { start: '2024-01-02T00:00:00Z', end: effective.end }, effectiveWindow: effective }),
    { requested: { start: '2024-01-02T00:00:00Z', end: effective.end }, effective })
  assert.deepEqual(windowDifference({ requestedWindow: null, effectiveWindow: effective }), { requested: null, effective })
  const result = { requestedWindow: { start: '2024-01-02T00:00:00Z', end: effective.end }, effectiveWindow: effective }
  assert.match(renderToStaticMarkup(<PreviewWindow result={result} />), /Requested window/)
  assert.doesNotMatch(renderToStaticMarkup(<PreviewWindow result={result} windowLines={false} />), /Requested window|Effective window/)
  const dialog = source('pages/FactorVariantDialog.tsx')
  assert.match(dialog, /const bounds = shown && windowDifference\(shown\)/)
  assert.match(dialog, /<dd data-window="effective"><span className="mono" translate="no">\{bounds\.effective\.start\} – \{bounds\.effective\.end\}<\/span><\/dd>/)
  assert.match(dialog, /<PreviewWindow result=\{shown\} windowLines=\{false\} \/>/)
})

// ------------------------------------------------------------------ 2. the server's group counts

test('the groups selects list the server’s published counts, 20 included, and fall back to 3, 5 and 10', () => {
  setLanguage('en')
  assert.deepEqual(quantileChoices(5, [3, 5, 10, 20]), [3, 5, 10, 20])
  assert.deepEqual(quantileChoices(7, [3, 5, 10, 20]), [3, 5, 7, 10, 20], 'the frozen count is always listed')
  assert.deepEqual(quantileChoices(null), [3, 5, 10])
  assert.deepEqual(quantileChoices(null, null), [3, 5, 10])
  const options = (html: string) => [...html.matchAll(/<option value="(\d+)"/g)].map(m => Number(m[1]))
  const select = renderToStaticMarkup(<QuantileSelect value={3} onChange={() => {}} choices={[3, 5, 10, 20]} />)
  assert.deepEqual(options(select), [3, 5, 10, 20])
  assert.match(select, /<option value="20">20 groups<\/option>/)
  assert.deepEqual(options(renderToStaticMarkup(<QuantileSelect value={3} onChange={() => {}} />)), [3, 5, 10])
  const off = renderToStaticMarkup(<QuantileSelect value={3} onChange={() => {}} choices={[]} reason="Groups are unused for single-asset temporal Studies." />)
  assert.match(off, /<select aria-label="Tear-sheet groups" class="fe-input" disabled=""/)
  assert.match(off, /<small class="muted">Groups are unused for single-asset temporal Studies\.<\/small>/)
  const form = renderToStaticMarkup(<AnalysisParameters value={defaultAnalysis} onChange={() => {}} onInspect={() => {}} inspectReason={null} groups={{ choices: [3, 5, 10, 20] }} />)
  assert.match(form, /<option value="20">20 groups<\/option>/)
  setLanguage('zh')
  try { assert.match(renderToStaticMarkup(<QuantileSelect value={3} onChange={() => {}} choices={[3, 5, 10, 20]} />), />20 组</) } finally { setLanguage('en') }
  const page = source('pages/IdeaWorkbench.tsx')
  assert.match(page, /quantiles=\{quantileChoices\(frozenValues\.quantiles, idea\?\.parameterSupport\?\.groupsSupported\?\.choices\)\}/)
  assert.match(page, /groups=\{\{ choices: selectedPackage\?\.parameterSupport\?\.groupsSupported\?\.choices, reason: capabilityReason\(selectedPackage\?\.parameterSupport\?\.groupsSupported\)\?\.text \}\}/)
})

// ------------------------------------------------------------------ 3. the repair of a failed first Run

const failed = { status: 'failed' } as Pick<RunRow, 'status'>
const succeeded = { status: 'succeeded' } as Pick<RunRow, 'status'>
const BLOCKED = 'Only repairable failed Runs of the bound initial Factor Study can be repaired here'

test('without a Session, only failed Runs read the initial candidate; a Session reads its own', () => {
  assert.equal(candidateRead('session-1', [failed], true), 'session-1')
  assert.equal(candidateRead(null, [], true), 'initial')
  assert.equal(candidateRead(null, [failed, failed], true), 'initial')
  assert.equal(candidateRead(null, [failed, succeeded], true), 'canonical')
  assert.equal(candidateRead(null, [failed], false), 'canonical', 'the initial read needs actions')
  assert.equal(candidateRead(null, [], false), 'canonical')
})

test('Core refusing the repair leaves the canonical candidate read-only with Core’s reason', async () => {
  const canonical: CandidateDoc = { path: 'factors/candidate.py', source: 'x', sha256: 'c', bytes: 1, editable: false, blockedReason: 'Canonical candidate is read-only after retained Runs; start a Session to edit.' }
  const reads: string[] = []
  const refusing = async (_project: string, session: string) => {
    reads.push(session)
    if (session === 'initial') throw new ActionHttpError('blocked', 409, 'studio.blocked', BLOCKED)
    return canonical
  }
  const doc = await readCandidate('idea', 'initial', true, refusing as typeof getCandidate)
  assert.deepEqual(reads, ['initial', 'canonical'])
  assert.equal(doc.editable, false)
  assert.equal(doc.blockedReason, BLOCKED)
  await assert.rejects(readCandidate('idea', 'initial', false, refusing as typeof getCandidate), /Only repairable/, 'a first read without Runs keeps the error')
  const other = async () => { throw new ActionHttpError('validation', 422, 'validation.failed', 'bad') }
  await assert.rejects(readCandidate('idea', 'initial', true, other as unknown as typeof getCandidate), /bad/)
  const editable = { ...canonical, editable: true, blockedReason: undefined }
  assert.equal(await readCandidate('idea', 'initial', true, (async () => editable) as unknown as typeof getCandidate), editable)
  setLanguage('zh')
  try { assert.doesNotMatch(uiValue(BLOCKED), /[A-Za-z]{3,}/) } finally { setLanguage('en') }
})

test('the candidate read keeps Core’s refusal code', async (t) => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, error: { code: 'studio.blocked', message: BLOCKED, issues: [] } }), { status: 409 })) as typeof fetch
  await assert.rejects(getCandidate('idea', 'initial'), (error: unknown) => error instanceof ActionHttpError && error.code === 'studio.blocked' && error.status === 409 && error.message === BLOCKED)
})

test('the editable initial candidate after a failed Run saves and starts a Session without a trial note', () => {
  const doc = { source: 'old', editable: true }
  const base = { doc, source: 'new', hasRun: true, note: '', savedForTrial: false, differs: null }
  assert.equal(boundRunReason({ ...base, sessionId: null }), null)
  assert.equal(boundRunReason({ ...base, sessionId: 'session-1' }), 'Describe this next trial in at least 8 characters.')
  assert.equal(boundRunReason({ ...base, doc: { ...doc, editable: false, blockedReason: BLOCKED }, sessionId: null }), BLOCKED)
  const page = source('pages/IdeaWorkbench.tsx')
  assert.match(page, /const read = candidateRead\(sessionId, runs, !!b\)/)
  assert.match(page, /readCandidate\(project\.id, read, repairRead\)/)
  assert.match(page, /\?\? \(repairing \? startBlocked\(catalog, STUDY\) : null\)\)/, 'Start session keeps the catalogue’s reason')
  assert.match(page, /repairing \? 'Start session' : 'Run analysis'/)
  assert.match(page, /saveCandidate\(b, project\.id, \{ session: sessionId \?\? 'initial', source, baseSha256: doc\.sha256 \}\)/)
  assert.match(page, /\{frozen && !repairRead && <label className="idea-trial-note">/)
})
