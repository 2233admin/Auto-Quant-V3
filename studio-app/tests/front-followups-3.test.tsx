import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorPoint, ProjectDataCheck, SessionTrialRow, SpreadPartition, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { checkFor, DataCheckResult, heldAfter, runDataCheck, type DataCheckState, type HeldCheck } from '../src/components/DataCheck'
import { splitLocalCurve } from '../src/components/spreadBasis'
import { setLanguage } from '../src/i18n'
import { archivedEntries, FactorLibrary, type FactorLibraryInitial } from '../src/library/FactorLibrary'
import { FactorSpark } from '../src/library/LibraryCards'
import { RestoreButton, restoreBlocked, type ArchiveCatalog } from '../src/library/projectArchive'
import { runColumns } from '../src/library/runColumns'
import type { HistoryRun } from '../src/library/runHistoryApi'
import { TrialCurveChart, trialLines } from '../src/library/TuningCurves'
import { Reconciliation } from '../src/pages/rl/RlBlocks'
import { syntheticWorkspace } from './libraryFixture'

const noop = () => {}
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
function inChinese<T>(run: () => T): T { setLanguage('zh'); try { return run() } finally { setLanguage('en') } }
function withGlobal<T>(name: string, value: unknown, run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  try { return run() } finally { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name) }
}
const withWindow = <T,>(run: () => T) => withGlobal('window', { location: { hash: '', search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, run)
const withCards = <T,>(run: () => T) => withGlobal('localStorage', { getItem: (key: string) => key === 'aq-studio-factor-layout' ? 'cards' : null, setItem() {} }, run)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length
const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')

// ------------------------------------------------------------------- 1. Restore follows the archive blocking rules

const library = (workspace: WorkspaceSummary, initial: FactorLibraryInitial) => withCards(() => withWindow(() => html(
  <ActionsProvider workspace={workspace} routeKey="factors" go={noop} refresh={noop}><FactorLibrary workspace={workspace} go={noop} initial={initial} /></ActionsProvider>,
)))
const ready = (restorable: [string, boolean][]): ArchiveCatalog => ({ state: 'ready', archivable: new Map(), restorable: new Map(restorable) })
const archivedWorkspace = { ...syntheticWorkspace([]), archivedProjects: [{ id: 'timing', name: 'BTC timing', kind: 'factor', archivedAt: null }] }
const restoreRow = (catalog: ArchiveCatalog) => /<li><span class="factor-archived-name"[\s\S]*?<\/li>/.exec(library(archivedWorkspace, { catalog, showArchived: true }))?.[0] ?? ''
const blockedRestore = (reason: string) => new RegExp(`<button type="button" class="abtn abtn--quiet" data-surface="restore-factor" aria-label="Restore BTC timing" title="${reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" aria-disabled="true" aria-describedby="([^"]+)">Restore</button><span id="\\1" class="sr-only">${reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</span></li>`)
const OPEN_RESTORE = '<button type="button" class="abtn abtn--quiet" data-surface="restore-factor" aria-label="Restore BTC timing">Restore</button></li>'

test('1: Restore of a listed archive is blocked with its reason while actions are off or loading, and open when Core offers it', () => {
  assert.match(restoreRow({ state: 'off' }), blockedRestore('Read-only session: actions are off.'))
  assert.match(restoreRow({ state: 'loading' }), blockedRestore('Loading…'))
  assert.ok(restoreRow(ready([['timing', true]])).endsWith(OPEN_RESTORE), restoreRow(ready([['timing', true]])))
  // Ready but not offered, or busy: the archive rules.
  assert.match(restoreRow(ready([])), blockedRestore('Studio does not offer restore for this Project.'))
  assert.match(restoreRow(ready([['timing', false]])), blockedRestore('This Project has a running job.'))
  // A catalog that could not load leaves the preview to decide, as for Archive; the toolbar shows Core's reason.
  assert.ok(restoreRow({ state: 'error', copy: { title: 'Could not load the available actions.', detail: 'x' } }).endsWith(OPEN_RESTORE))
  assert.match(inChinese(() => restoreRow({ state: 'off' })), /title="只读会话：操作已关闭。" aria-disabled="true"/)
  assert.match(inChinese(() => restoreRow(ready([]))), /title="Studio 未对该项目提供恢复。" aria-disabled="true"/)
})

test('1: a blocked Restore does nothing on click; restoreBlocked mirrors archiveBlocked', () => {
  let asked = 0
  const press = (blocked: string | null) => (RestoreButton({ name: 'F', blocked, reasonId: 'r', onRestore: () => { asked += 1 } }) as ReactElement<{ onClick: () => void }>).props.onClick()
  press('Loading…'); assert.equal(asked, 0)
  press(null); assert.equal(asked, 1)
  assert.equal(restoreBlocked({ state: 'off' }, 'a'), 'Read-only session: actions are off.')
  assert.equal(restoreBlocked({ state: 'loading' }, 'a'), 'Loading…')
  assert.equal(restoreBlocked(ready([['a', true]]), 'a'), null)
  assert.equal(restoreBlocked(ready([['a', false]]), 'a'), 'This Project has a running job.')
  assert.equal(restoreBlocked(ready([['a', true]]), 'z'), 'Studio does not offer restore for this Project.')
})

// ------------------------------------------------------------------- 2. guards

test('2: a byte check answer without a diagnostics array lists none instead of throwing', async () => {
  const previous = globalThis.fetch
  try {
    for (const diagnostics of [undefined, null, {}, 'none']) {
      const body: Record<string, unknown> = { projectId: 'timing', verification: 'bytes', valid: false, checkedAt: null }
      if (diagnostics !== undefined) body.diagnostics = diagnostics
      globalThis.fetch = (async () => json(body)) as typeof fetch
      const states: DataCheckState[] = []
      await runDataCheck('timing', s => states.push(s))
      assert.deepEqual(states, [{ state: 'busy' }, { state: 'done', check: { projectId: 'timing', verification: 'bytes', valid: false, checkedAt: null, diagnostics: [] } }], String(diagnostics))
      assert.equal(html(<DataCheckResult check={states[1]} />), '<div class="data-check-result" data-valid="false" role="status"><span class="data-check-word">Bytes invalid</span></div>')
    }
  } finally { globalThis.fetch = previous }
})

test('2: an archivedProjects value that is not a list is ignored: the catalog restore targets stand in, the page renders', () => {
  for (const listed of [{}, 'timing', 3, { id: 'timing', name: 'BTC timing' }]) {
    assert.deepEqual(archivedEntries(listed as never, ready([['carry', true]]), new Map()), [{ id: 'carry', name: 'carry', kind: null, archivedAt: null }], JSON.stringify(listed))
    assert.deepEqual(archivedEntries(listed as never, { state: 'off' }, new Map()), [])
  }
  const page = library({ ...syntheticWorkspace([]), archivedProjects: { timing: { name: 'BTC timing' } } as never }, { catalog: ready([['carry', true]]), showArchived: true })
  assert.match(page, />Archived \(1\)<\/button>/)
  assert.match(page, /<li><span class="factor-archived-name" translate="no" title="carry">carry<\/span><button type="button" class="abtn abtn--quiet" data-surface="restore-factor" aria-label="Restore carry">Restore<\/button><\/li>/)
  assert.doesNotMatch(library({ ...syntheticWorkspace([]), archivedProjects: 'timing' as never }, { catalog: { state: 'off' } }), /factor-archived/)
})

// ------------------------------------------------------------------- 4. reconciliation words

test('4: the reconciliation result word is translated', () => {
  assert.equal(html(<Reconciliation passed />), '<p class="small muted">Server reconciliation passed.</p>')
  assert.equal(html(<Reconciliation passed={false} />), '<p class="small muted">Server reconciliation FAILED.</p>')
  assert.equal(inChinese(() => html(<Reconciliation passed />)), '<p class="small muted">服务端核对通过。</p>')
  assert.equal(inChinese(() => html(<Reconciliation passed={false} />)), '<p class="small muted">服务端核对失败。</p>')
  assert.equal(html(<Reconciliation passed={undefined} />), '')
})

// ------------------------------------------------------------------- 5. the manifest row under the card link

test('5: on a card only the manifest tag, button and links rise above the card link, never the whole row', () => {
  const css = readFileSync(join(pkg, 'src/library/cards.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const raised = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => /z-index:\s*[1-9]/.test(m[2])).flatMap(m => m[1].split(',').map(s => s.trim()))
  assert.ok(!raised.some(s => /\.data-check$/.test(s)), raised.join(' | '))
  for (const s of ['.factor-card .data-check-tag', '.factor-card .data-check button', '.factor-card .data-check a']) assert.ok(raised.includes(s), s)
})

// ------------------------------------------------------------------- 6. compounding of compact long-short curves

const GROWTH: FactorPoint[] = [
  { timestamp: '2025-01-02', split: 'train', value: 1 }, { timestamp: '2025-02-02', split: 'train', value: 1.03 },
  { timestamp: '2025-03-02', split: 'validation', value: 1 }, { timestamp: '2025-05-02', split: 'validation', value: 1.04 },
]
const Q5 = { groups: 5, long: 'Q5', short: 'Q1' }
const spark = (partition: SpreadPartition) => html(<FactorSpark kind="long-short-growth" points={GROWTH} partition={partition} />)

test('6: Core\'s compounding decides split-local drawing when published; without it, named groups do', () => {
  assert.equal(splitLocalCurve({ ...Q5, compounding: 'continuous' }), false)
  assert.equal(splitLocalCurve({ ...Q5, compounding: 'split-local' }), true)
  assert.equal(splitLocalCurve({ compounding: 'split-local' }), true)
  assert.equal(splitLocalCurve({ compounding: 'continuous' }), false)
  // Absent (or null): today's rule.
  assert.equal(splitLocalCurve(Q5), true)
  assert.equal(splitLocalCurve({ ...Q5, compounding: null }), true)
  assert.equal(splitLocalCurve({}), false)
  assert.equal(splitLocalCurve(null), false)
  // Card and list sparkline: continuous with names is one line, named for no split; split-local is one line per split.
  const continuous = spark({ ...Q5, compounding: 'continuous' })
  assert.equal(count(continuous, /<polyline /g), 1)
  assert.doesNotMatch(continuous, /data-split-local|by split/)
  const local = spark({ ...Q5, compounding: 'split-local' })
  assert.equal(count(local, /<polyline /g), 2)
  assert.match(local, /data-split-local="true"[^>]*aria-label="Q5−Q1 gross growth by split, permitted splits only"/)
  assert.equal(count(spark(Q5), /<polyline /g), 2)
  assert.equal(count(spark({}), /<polyline /g), 1)
})

const historyRun = (extra: Partial<HistoryRun>): HistoryRun => ({
  id: 'r', project: { id: 'desk', name: 'Desk' }, studyId: 'study', subject: 'factor', objectKind: 'factor', lane: 'Factor', verdict: 'KEEP', status: 'succeeded',
  primaryMetric: 'validation_mean_ic', primaryValue: 0.02, startedAt: '2026-11-01T12:00:00Z', durationMs: 1200, sourceHash: 'src', datasetId: 'data', costModelId: null,
  assetClass: null, baseInterval: null, testAuditVisible: false, curveKind: 'long-short-growth', points: GROWTH, ...extra,
} as HistoryRun)
const curveCell = (r: HistoryRun) => html(<>{runColumns([], noop).find(c => c.id === 'curve')!.render(r)}</>)
const trialRow = (extra: Partial<SessionTrialRow> = {}): SessionTrialRow => ({
  trial: { session: 's', run: 'run-1' }, sequence: 1, role: 'candidate', verdict: 'KEEP', status: 'succeeded', curveKind: 'long-short-growth', points: GROWTH, ...extra,
})
const subpaths = (row: SessionTrialRow) => {
  const { mode, lines } = trialLines([row], () => '#1')
  return count(html(<TrialCurveChart mode={mode!} lines={lines} width={600} height={280} focus={null} onFocus={noop} marked={[]} />), /M/g)
}

test('6: history rows and Session trial rows follow the same compounding rule', () => {
  assert.equal(count(curveCell(historyRun({ ...Q5, compounding: 'continuous' })), /<polyline /g), 1)
  assert.equal(count(curveCell(historyRun({ ...Q5, compounding: 'split-local' })), /<polyline /g), 2)
  assert.equal(count(curveCell(historyRun(Q5)), /<polyline /g), 2)
  // Each trial line is one path per split only when split-local: two M commands in the line and two in its hover target.
  assert.equal(subpaths(trialRow({ ...Q5, compounding: 'continuous' })), 2)
  assert.equal(subpaths(trialRow({ ...Q5, compounding: 'split-local' })), 4)
  assert.equal(subpaths(trialRow(Q5)), 4)
  assert.equal(subpaths(trialRow()), 2)
})

// ------------------------------------------------------------------- 7. a byte check belongs to its Project

const checked = (projectId: string): ProjectDataCheck => ({ projectId, verification: 'bytes', valid: true, checkedAt: null, diagnostics: [] })

test('7: a byte check result shows only under the Project it was run for, and a superseded answer is dropped', async () => {
  const held: HeldCheck = { project: 'a', check: { state: 'done', check: checked('a') } }
  assert.deepEqual(checkFor(held, 'a'), held.check)
  assert.deepEqual(checkFor(held, 'b'), { state: 'idle' })
  // The component moves from A to B while A is checking, and B is checked too: A's late answer never lands.
  const answers = new Map<string, (r: Response) => void>()
  const previous = globalThis.fetch
  globalThis.fetch = ((url: string) => new Promise<Response>(resolve => answers.set(new URLSearchParams(url.split('?')[1]).get('project')!, resolve))) as typeof fetch
  try {
    let state: HeldCheck = { project: 'a', check: { state: 'idle' } }
    const report = (project: string) => (next: DataCheckState) => { state = heldAfter(state, project, next) }
    const a = runDataCheck('a', report('a'))
    assert.deepEqual(checkFor(state, 'a'), { state: 'busy' })
    assert.deepEqual(checkFor(state, 'b'), { state: 'idle' })
    const b = runDataCheck('b', report('b'))
    answers.get('a')!(json(checked('a')))
    await a
    assert.deepEqual(checkFor(state, 'b'), { state: 'busy' })
    assert.deepEqual(checkFor(state, 'a'), { state: 'idle' })
    answers.get('b')!(json(checked('b')))
    await b
    assert.deepEqual(checkFor(state, 'b'), { state: 'done', check: checked('b') })
    assert.deepEqual(checkFor(state, 'a'), { state: 'idle' })
    // Without another check, A's answer stays A's: shown under A, not under B.
    let only: HeldCheck = { project: 'a', check: { state: 'idle' } }
    const solo = runDataCheck('a', next => { only = heldAfter(only, 'a', next) })
    answers.get('a')!(json(checked('a')))
    await solo
    assert.deepEqual(checkFor(only, 'a'), { state: 'done', check: checked('a') })
    assert.deepEqual(checkFor(only, 'b'), { state: 'idle' })
  } finally { globalThis.fetch = previous }
})

// ------------------------------------------------------------------- 9. trial charts withhold test points

const WITH_TEST: FactorPoint[] = [...GROWTH, { timestamp: '2025-07-02', split: 'test', value: 1.2 }]

test('9: trial lines keep the test points Core sends unless the row says the test audit is not visible', () => {
  for (const curveKind of ['long-short-growth', 'portfolio-net-growth'] as const) {
    const drawn = (extra: Partial<SessionTrialRow>) => trialLines([trialRow({ curveKind, points: WITH_TEST, ...extra })], () => '#1').lines[0].points.map(p => p.y)
    assert.deepEqual(drawn({}), [1, 1.03, 1, 1.04, 1.2], curveKind)
    assert.deepEqual(drawn({ testAuditVisible: null }), [1, 1.03, 1, 1.04, 1.2], curveKind)
    assert.deepEqual(drawn({ testAuditVisible: undefined }), [1, 1.03, 1, 1.04, 1.2], curveKind)
    assert.deepEqual(drawn({ testAuditVisible: false }), [1, 1.03, 1, 1.04], curveKind)
    assert.deepEqual(drawn({ testAuditVisible: true }), [1, 1.03, 1, 1.04, 1.2], curveKind)
  }
})
