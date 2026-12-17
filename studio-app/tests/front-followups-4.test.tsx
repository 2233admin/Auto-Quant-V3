import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot, SessionSnapshot, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { followJob, jobGone, type Poll } from '../src/actions/JobPanel'
import type { ActionsBootstrap } from '../src/actions/types'
import { setLanguage } from '../src/i18n'
import { editorRunReason, reloadDraft, startSessionReason, type Load } from '../src/pages/FactorEditor'
import { latestOnly } from '../src/pages/factorVariant'
import { needsSources, RunSourcesView, type ReplaceDraft, type RunSourcesLoad } from '../src/pages/RunParametersDialog'
import { StrategyPage } from '../src/pages/strategy/Strategy'

const SRC = resolve(process.cwd(), 'studio-app/src')
const source = (file: string) => readFileSync(resolve(SRC, file), 'utf8')
const b: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Test', catalog: '' }
function inChinese<T>(run: () => T): T { setLanguage('zh'); try { return run() } finally { setLanguage('en') } }

/** Answer every request from `reply`; record what was asked. */
function serve(t: TestContext, reply: (url: string) => Response | Promise<Response>): string[] {
  const calls: string[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = (async (input: string | URL | Request) => { calls.push(String(input)); return reply(String(input)) }) as typeof fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  })
  return calls
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
/** Let pending fetches and their handlers run. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)) }

/** The first element under `node` whose props satisfy `match`. */
function findElement(node: unknown, match: (props: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const hit = findElement(child, match); if (hit) return hit } return null }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const props = (node as { props: Record<string, unknown> }).props
  return match(props) ? props : findElement(props.children, match)
}

// ------------------------------------------------------------------- 1. the Strategy code draft survives a tab switch

const STUDY = 'ohlcv-portfolio-quality'
const S1 = 'session-20261201T000000000000Z-aaaaaaaaaaaa'
const R1 = 'run-20261201T010000000000Z-111111111111'
const desk = {
  id: 'desk', name: 'Desk', description: 'Q',
  studies: [{ id: STUDY, name: 'P', description: '', subjectKind: 'factor', primaryMetric: 'validation_net_sharpe', direction: 'maximize' }],
  runs: [{ id: R1, status: 'succeeded', studyId: STUDY, subject: { kind: 'factor', name: 'f' }, primaryMetric: 'validation_net_sharpe', primaryValue: 1.3, startedAt: '2026-12-01T01:00:00+00:00', summary: '', history: { primaryMetric: 'validation_net_sharpe', primaryValue: 1.3 }, metrics: {} }],
  sessions: [{ id: S1, studyId: STUDY, status: 'active', session: { id: S1, studyId: STUDY, status: 'active', createdAt: '2026-12-01T00:30:00+00:00' }, experiments: [] } as unknown as SessionSnapshot],
  portfolioExplorer: { run: { id: R1 }, parameterNeighborhood: { available: false } },
  library: { factors: [], strategies: [{ state: 'Backtested', studyId: STUDY, updatedAt: null, points: [] }] },
} as unknown as ProjectSnapshot
const OFF = { projects: [] } as unknown as WorkspaceSummary
function strategyPage(hash: string, node: ReactNode = <StrategyPage project={desk} go={() => {}} />) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash, search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout } })
  try { return renderToStaticMarkup(<ActionsProvider workspace={OFF} routeKey="strategy" go={() => {}} refresh={() => {}}>{node}</ActionsProvider>) }
  finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window') }
}

test('1: the Strategy code editor has its own panel, mounted once opened and only hidden on other tabs', () => {
  setLanguage('en')
  const code = strategyPage('#tab-code')
  assert.match(code, /<div class="strategy-panel" role="tabpanel" id="panel-code" aria-labelledby="tab-code"><section class="wb-pane" aria-label="Candidate editor">/)
  assert.equal(code.split('class="strategy-panel"').length - 1, 1, 'no second panel beside the open code tab')
  // Not opened yet: the editor is not mounted at all.
  const tuning = strategyPage('#tab-tuning')
  assert.match(tuning, /<div class="strategy-panel" role="tabpanel" id="panel-tuning" aria-labelledby="tab-tuning">/)
  assert.doesNotMatch(tuning, /id="panel-code"|aria-label="Candidate editor"/)
  // Once opened it stays mounted (nothing resets the latch) and another tab only hides it, so the draft state survives.
  const page = source('pages/strategy/Strategy.tsx')
  assert.match(page, /if \(tab === 'code' && !codeOpened\) setCodeOpened\(true\)/)
  assert.doesNotMatch(page, /setCodeOpened\(false\)/)
  assert.match(page, /\{codeOpened && <div className="strategy-panel" role="tabpanel" id="panel-code" aria-labelledby="tab-code" hidden=\{tab !== 'code'\}>\s*<StrategyCode key=\{project\.id\} project=\{project\} study=\{strategy\?\.studyId\} \/>/)
  assert.match(source('pages/strategy/strategy.css'), /\.strategy-panel\[hidden\] \{ display: none; \}/)
})

// ------------------------------------------------------------------- 2. Load into editor never silently replaces unsaved edits

test('2: with unsaved edits, Load into editor first arms as "Replace unsaved edits"; only the second click replaces', () => {
  setLanguage('en')
  const ready: RunSourcesLoad = { state: 'ready', sources: { project: 'momentum', run: 'run-1', files: [{ path: 'factors/candidate.py', sha256: 'a'.repeat(64), size: 12, text: 'def f(): ...' }] } }
  const loaded: string[] = []
  let arms = 0
  const button = (replace: ReplaceDraft | null, loadReason: string | null = null) =>
    (findElement(RunSourcesView({ load: ready, onLoad: text => loaded.push(text), replace, loadReason }), p => Array.isArray(p.secondary))!.secondary as { label: string; onClick?: () => void; disabled?: boolean }[])[0]
  // A clean editor: one click loads, as before.
  button(null).onClick!()
  assert.deepEqual(loaded, ['def f(): ...'])
  // Unsaved edits: the first click only arms.
  const first = button({ armed: false, arm: () => { arms += 1 } })
  assert.equal(first.label, 'Load into editor')
  first.onClick!()
  assert.equal(arms, 1)
  assert.equal(loaded.length, 1, 'nothing replaced on the first click')
  const second = button({ armed: true, arm: () => { arms += 1 } })
  assert.equal(second.label, 'Replace unsaved edits')
  second.onClick!()
  assert.deepEqual([arms, loaded.length], [1, 2])
  // A blocked load stays blocked whatever the draft holds.
  assert.equal(button({ armed: true, arm: () => {} }, 'An analysis is running. Wait for it to finish.').disabled, true)
  assert.match(inChinese(() => renderToStaticMarkup(<RunSourcesView load={ready} onLoad={() => {}} replace={{ armed: true, arm: () => {} }} />)), />替换未保存的修改</)
  // The Factor page hands its dirty flag through; the dialog arms per opening.
  assert.match(source('pages/IdeaWorkbench.tsx'), /loadSourceReason=\{loadSourceReason && uiText\(loadSourceReason\)\} loadSourceDirty=\{dirty\} \/>/)
  assert.match(source('pages/IdeaVerdict.tsx'), /onLoad=\{onLoadSource\} loadReason=\{loadSourceReason\} dirty=\{loadSourceDirty\} \/>/)
  const dialog = source('pages/RunParametersDialog.tsx')
  assert.match(dialog, /replace=\{dirty \? \{ armed, arm: \(\) => setArmed\(true\) \} : null\}/)
  assert.match(dialog, /useEffect\(\(\) => \{ if \(!open\) setArmed\(false\) \}, \[open\]\)/)
})

// ------------------------------------------------------------------- 3. a job Studio no longer knows does not hold the page

test('3: a job Studio no longer knows ends the follow: the terminal callback gets its id once and polling stops', async t => {
  const calls = serve(t, () => json(404, { ok: false, error: { code: 'studio.unknown-job', message: 'Unknown job job-gone' } }))
  let poll: Poll = { job: null, error: null, failures: 0 }
  const ended: string[] = []
  const stop = followJob('job-gone', b, update => { poll = update(poll) }, id => ended.push(id))
  await settle()
  stop()
  assert.deepEqual(ended, ['job-gone'], 'the provider marks this id finished, so jobRunning turns false')
  assert.deepEqual(calls, ['/api/v1/jobs/job-gone'])
  assert.equal(poll.error?.kind, 'unknown-job')
  assert.equal(jobGone(poll.error), true)
  // The panel and the slim bar both report the end through the provider's jobFinished(jobId).
  assert.match(source('actions/JobPanel.tsx'), /const \{ job, error, failures \} = useJob\(jobId, bootstrap, jobFinished\)/)
  assert.match(source('actions/LoopProgress.tsx'), /<RunningInner jobId=\{jobId\} bootstrap=\{bootstrap\} onFinished=\{onFinished\} finish=\{jobFinished\} close=\{\(\) => setActiveJobId\(null\)\} \/>/)
  // With the dock hidden, the slim bar gives way instead of waiting forever.
  assert.match(source('actions/LoopProgress.tsx'), /useEffect\(\(\) => \{\s*if \(jobGone\(error\)\) close\(\)/)
})

test('3: a finished job ends the follow once; a lost connection or a rejected token does not count as an end', async t => {
  let answer: () => Response = () => json(200, { ok: true, data: { jobId: 'job-1', status: 'succeeded' } })
  serve(t, () => answer())
  const ended: string[] = []
  let poll: Poll = { job: null, error: null, failures: 0 }
  let stop = followJob('job-1', b, update => { poll = update(poll) }, id => ended.push(id))
  await settle(); stop()
  assert.deepEqual(ended, ['job-1'])
  assert.equal(poll.job?.status, 'succeeded')
  answer = () => { throw new TypeError('fetch failed') }
  stop = followJob('job-2', b, update => { poll = update(poll) }, id => ended.push(id))
  await settle(); stop()
  assert.equal(poll.error?.kind, 'network')
  answer = () => json(403, { ok: false, error: { code: 'studio.token', message: 'bad token' } })
  stop = followJob('job-3', b, update => { poll = update(poll) }, id => ended.push(id))
  await settle(); stop()
  assert.equal(poll.error?.kind, 'token')
  assert.deepEqual(ended, ['job-1'])
  assert.equal(jobGone(poll.error), false)
})

// ------------------------------------------------------------------- 4. the Run code tab after closing mid-load or a network error

test('4: reopening the parameters dialog fetches again after a close mid-load or a network error, never after Core answered', () => {
  const key = 'momentum\nrun-1'
  const kept = (load: RunSourcesLoad, k = key) => ({ key: k, load })
  assert.equal(needsSources(null, key), true)
  assert.equal(needsSources(kept({ state: 'loading' }), key), true, 'closing aborted the request; its pending mark is not an answer')
  assert.equal(needsSources(kept({ state: 'error', code: 'network', message: 'Failed to fetch' }), key), true, 'a network failure is retried on reopen')
  assert.equal(needsSources(kept({ state: 'ready', sources: { project: 'momentum', run: 'run-1', files: [] } }), key), false)
  assert.equal(needsSources(kept({ state: 'absent' }), key), false)
  assert.equal(needsSources(kept({ state: 'error', code: 'run-sources.tampered', message: 'x' }), key), false, 'Core’s refusal is kept')
  assert.equal(needsSources(kept({ state: 'absent' }, 'momentum\nrun-0'), key), true, 'another Run')
  const dialog = source('pages/RunParametersDialog.tsx')
  assert.match(dialog, /if \(!open \|\| !runId \|\| !needsSources\(sources, key\)\) return/)
  // An answer that arrives after the abort is dropped, so the pending mark stays and the next open fetches.
  assert.match(dialog, /\.then\(load => \{ if \(!controller\.signal\.aborted\) setSources\(\{ key, load \}\) \}\)/)
})

// ------------------------------------------------------------------- 5. the variant target Project id is frozen while it is being created

test('5: creating the target Project locks the id, drops an answer the dialog no longer wants, and refreshes the lists', () => {
  // The token mechanism: an id edit or a parameter change resets the dialog, which cancels the request in flight.
  const requests = latestOnly()
  const request = requests.begin()
  assert.equal(request.current(), true)
  requests.cancel()
  assert.equal(request.current(), false)
  const dialog = source('pages/FactorVariantDialog.tsx')
  assert.match(dialog, /<input className="fe-input mono" value=\{id\}[^\n]*disabled=\{busy\}\s*onChange=\{e => \{ setId\(e\.target\.value\); reset\(\) \}\}/)
  const create = /const createTarget = async \(\) => \{([\s\S]*?)\n {2}\}/.exec(dialog)?.[1] ?? ''
  assert.match(create, /const request = requests\.begin\(\)/)
  assert.match(create, /await confirmVariantIntake\(b, declaring\.intake\)\s*actions\?\.jobFinished\(\)\s*if \(request\.current\(\)\) setDeclaring\(\{ \.\.\.declaring, intake: null \}\)/)
  assert.match(create, /catch \(e\) \{ if \(request\.current\(\)\) setError\(analysisError\(e\)\) \}/)
})

// ------------------------------------------------------------------- 6. Save reloads the catalogue

test('6: after Save the catalogue is read again, so a block that described the old file does not outlive it', () => {
  setLanguage('en')
  const same = { session: 's', available: false, blockedBy: 'Blocked: Session s candidate does not differ from the leader' }
  const ready: Load = { state: 'ready', doc: { source: 'SAVED', sha256: 'sha', editable: true } as Extract<Load, { state: 'ready' }>['doc'] }
  const base = { mode: 'on' as const, catalog: { state: 'ready' as const }, activeJob: null, staleReason: null, picked: same, dirty: false, load: ready, conflict: false, hypProblem: null, phase: 'idle' as const }
  // The catalogue entry is about the file on disk: once saved (no longer dirty) it blocks Run until it is reloaded.
  assert.equal(editorRunReason(base).reason, same.blockedBy)
  assert.equal(editorRunReason({ ...base, picked: { ...same, available: true, blockedBy: null } }).reason, null)
  const editor = source('pages/FactorEditor.tsx')
  assert.match(editor, /const saveAndReload = async \(\) => \{\s*if \(await save\(\)\) catalog\.reload\(\)\s*\}/)
  assert.match(editor, /button\(<>\{SAVE_ICON\}\{btnText\('Save'\)\}<\/>, \(\) => void saveAndReload\(\), saveReason/)
})

// ------------------------------------------------------------------- 7. a finished job does not wipe unsaved edits

test('7: a reload keeps edits typed since the last load or save; the first read and Reload from disk take the file', () => {
  // First read of the file.
  assert.deepEqual(reloadDraft({ typed: '', synced: null, file: 'A', discard: false }), { draft: 'A', kept: false, changed: false })
  // Clean field: the file wins, even when it changed.
  assert.deepEqual(reloadDraft({ typed: 'A', synced: 'A', file: 'B', discard: false }), { draft: 'B', kept: false, changed: false })
  // Unsaved edits over an unchanged file: kept, no conflict, and the reloaded sha becomes the save base.
  assert.deepEqual(reloadDraft({ typed: 'A edited', synced: 'A', file: 'A', discard: false }), { draft: 'A edited', kept: true, changed: false })
  // Unsaved edits over a file that changed: kept, and the conflict note appears.
  assert.deepEqual(reloadDraft({ typed: 'A edited', synced: 'A', file: 'B', discard: false }), { draft: 'A edited', kept: true, changed: true })
  // Reload from disk discards on purpose; edits that equal the file are nothing to keep.
  assert.deepEqual(reloadDraft({ typed: 'A edited', synced: 'A', file: 'B', discard: true }), { draft: 'B', kept: false, changed: false })
  assert.deepEqual(reloadDraft({ typed: 'B', synced: 'A', file: 'B', discard: false }), { draft: 'B', kept: false, changed: false })
  const editor = source('pages/FactorEditor.tsx')
  const effect = /getCandidate\(project\.id, loadSession, controller\.signal\)([\s\S]*?)return \(\) => controller\.abort\(\)/.exec(editor)?.[1] ?? ''
  assert.match(effect, /const next = reloadDraft\(\{ typed: typed\.current, synced: synced\.current, file: doc\.source, discard: discard\.current \}\)/)
  assert.match(effect, /setLoad\(\{ state: 'ready', doc \}\)\s*if \(!next\.kept\) setDraft\(next\.draft\)\s*setConflict\(\(was\) => next\.kept && \(was \|\| next\.changed\)\)/)
  assert.doesNotMatch(effect, /setDraft\(doc\.source\)/)
  // A save moves the base; Reload from disk is the explicit discard.
  assert.match(editor, /synced\.current = draft\s*setLoad\(\{ state: 'ready', doc: \{ \.\.\.doc, source: draft, sha256/)
  assert.match(editor, /onClick=\{\(\) => \{ discard\.current = true; setReloadNonce\(\(n\) => n \+ 1\) \}\} title=\{uiText\("Reload discards your edits\."\)\}/)
  // A Session change remounts the editor, so a new Session never inherits the old field.
  assert.match(editor, /<CandidateEditor key=\{JSON\.stringify\(\[project\.id, studyId, loadSession\]\)\}/)
})

// ------------------------------------------------------------------- Start session waits for the job this page launched

test('Start session is blocked while a job this page launched is still running, in both languages', () => {
  setLanguage('en')
  const offered = { available: true, blockedBy: null }
  assert.equal(startSessionReason(null, null, offered), null)
  assert.equal(startSessionReason(null, 'job-1', offered), 'Blocked: job job-1 is already running in this Project.')
  assert.equal(startSessionReason('job-a', 'job-b', offered), 'Blocked: job job-a is already running in this Project.', 'the catalogue’s job first')
  assert.equal(startSessionReason(null, null, undefined), 'Blocked: the server does not offer Start session for this Study.')
  assert.equal(startSessionReason(null, null, { available: false, blockedBy: null }), 'Blocked: this Study cannot start a Session.')
  assert.equal(startSessionReason(null, null, { available: false, blockedBy: 'Blocked: x' }), 'Blocked: x')
  assert.equal(inChinese(() => startSessionReason(null, 'job-1', offered)), '已阻止：任务 job-1 正在此项目中运行。')
  assert.match(source('pages/FactorEditor.tsx'), /const startBlock = startSessionReason\(activeJob, jobRunning \? activeJobId : null, startEntry\)/)
})
