import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot, SessionSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { OpenAliceHandoffView } from '../src/pages/assistant/OpenAliceHandoff'
import { handoffQuery, handoffUrl, openHandoff, pageHandoff, runCheck, runSession } from '../src/pages/assistant/openaliceLink'

test('the assistant opens OpenAlice in a new tab, naming the desk state and the default-port fallback', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const desk = renderToStaticMarkup(<OpenAliceHandoffView link={{ url: 'http://127.0.0.1:3005/auto-quant/workspaces/aq-main', originSource: 'configured-port', workspaceId: 'aq-main' }} />)
    assert.match(desk, /href="http:\/\/127\.0\.0\.1:3005\/auto-quant\/workspaces\/aq-main" target="_blank" rel="noopener noreferrer"/)
    assert.match(desk, language === 'en' ? /Open in OpenAlice/ : /在 OpenAlice 中打开/)
    assert.doesNotMatch(desk, /AQ_OPENALICE_URL|No default AutoQuant desk|还没有设置默认/)
    const landing = renderToStaticMarkup(<OpenAliceHandoffView link={{ url: 'http://127.0.0.1:47331/auto-quant', originSource: 'default-port', workspaceId: null }} />)
    assert.match(landing, language === 'en' ? /No default AutoQuant desk is set/ : /还没有设置默认的 AutoQuant 工作区/)
    assert.match(landing, /AQ_OPENALICE_URL/)
    assert.match(landing, /openalice up/)
    assert.match(renderToStaticMarkup(<OpenAliceHandoffView link={null} />), language === 'en' ? /Loading…/ : /加载中/)
  }
  setLanguage('en')
})

// ------------------------------------------------------------------ page hand-offs with identifiers

const sessions = [
  { session: { id: 'session-old', studyId: 'factor-study', status: 'stale', baseline: { runId: 'run-0' } }, experiments: [] },
  { session: { id: 'session-1', studyId: 'factor-study', status: 'active', baseline: { runId: 'run-1' }, leader: { runId: 'run-2' } }, experiments: [{ runId: 'run-3' }] },
] as unknown as SessionSnapshot[]
const project = { id: 'timing', sessions } as unknown as Pick<ProjectSnapshot, 'id' | 'sessions'>
const LINK = { schemaVersion: 1, kind: 'autoquant-studio-openalice-handoff', workspaceId: 'desk', originSource: 'configured-port' }
const DESK = 'http://127.0.0.1:3005/auto-quant/workspaces/desk'

test('a page hands off its Project, Study, Run, that Run’s active Session and, to fix a failed Run, its check', () => {
  assert.equal(handoffQuery({ project: 'timing', study: 'factor-study', run: null, session: '', intent: 'fix', check: 'factor.api' }), 'project=timing&study=factor-study&intent=fix&check=factor.api')
  assert.equal(handoffQuery({}), '')
  assert.equal(runCheck({ status: 'failed', errors: [{ code: 'other.code' }, { code: 'factor.lookahead' }, { code: 'factor.api' }] } as never), 'factor.lookahead')
  assert.equal(runCheck({ status: 'failed', errors: [{ code: 'judge.timeout' }] } as never), 'judge.timeout')
  assert.equal(runCheck({ status: 'failed', errors: [{ code: 'study.unknown' }] } as never), null, 'only the codes Core forwards')
  assert.equal(runCheck({ status: 'succeeded', errors: [{ code: 'factor.api' }] } as never), null)
  assert.equal(runCheck(null), null)
  for (const run of ['run-1', 'run-2', 'run-3']) assert.equal(runSession(sessions, 'factor-study', run), 'session-1', run)
  assert.equal(runSession(sessions, 'factor-study', 'run-0'), null, 'a Run outside the active Session sends no Session')
  assert.equal(runSession(sessions, 'factor-study', null), 'session-1')
  assert.equal(runSession(sessions, 'portfolio-study', 'run-1'), null)
  const failedRun = { id: 'run-3', status: 'failed', errors: [{ code: 'policy.bounds' }] } as never
  assert.deepEqual(pageHandoff(project, 'factor-study', failedRun, 'fix'), { project: 'timing', study: 'factor-study', run: 'run-3', session: 'session-1', intent: 'fix', check: 'policy.bounds' })
  assert.deepEqual(pageHandoff(project, 'factor-study', failedRun, 'optimise'), { project: 'timing', study: 'factor-study', run: 'run-3', session: 'session-1', intent: 'optimise', check: null })
  assert.equal(handoffQuery(pageHandoff(project, 'factor-study', { id: 'run-9' }, 'optimise')), 'project=timing&study=factor-study&run=run-9&intent=optimise')
})

test('the hand-off asks Studio for the link; a 422 openalice.invalid-context falls back to the plain desk link', async (t) => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  const asked: string[] = []
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const serve = (route: (url: string) => Response) => { globalThis.fetch = (async (url: string) => { asked.push(url); return route(url) }) as unknown as typeof fetch }
  const invalid = { ok: false, error: { code: 'validation.failed', message: 'Invalid handoff context', issues: [{ path: 'query', code: 'openalice.invalid-context', message: 'Invalid handoff context' }] } }

  serve(url => answer(200, { ...LINK, url: `${DESK}?${url.split('?')[1]}`, context: {} }))
  assert.equal(await handoffUrl({ project: 'timing', run: 'run-1', intent: 'optimise' }), `${DESK}?project=timing&run=run-1&intent=optimise`)
  assert.deepEqual(asked.splice(0), ['/api/v1/openalice?project=timing&run=run-1&intent=optimise'])

  serve(url => (url.includes('?') ? answer(422, invalid) : answer(200, { ...LINK, url: DESK })))
  assert.equal(await handoffUrl({ project: 'timing', run: 'run-gone', intent: 'fix' }), DESK)
  assert.deepEqual(asked.splice(0), ['/api/v1/openalice?project=timing&run=run-gone&intent=fix', '/api/v1/openalice'])

  serve(() => answer(422, { ok: false, error: { code: 'validation.failed', message: 'Other refusal', issues: [{ code: 'other' }] } }))
  await assert.rejects(handoffUrl({ project: 'timing' }), /Other refusal/)
  assert.equal(asked.splice(0).length, 1, 'only the invalid-context refusal falls back')

  serve(() => answer(500, { ok: false, error: { code: 'studio.failed', message: 'Studio failed' } }))
  await assert.rejects(handoffUrl({ project: 'timing' }), /Studio failed/)
})

test('the new tab opens inside the click and goes to OpenAlice once Studio answers; it closes when Studio cannot answer', async (t) => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  const opened: unknown[][] = []
  const tab = () => ({ opener: {} as unknown, location: { href: '' }, closed: false, close() { this.closed = true } })
  const opener = (made: ReturnType<typeof tab> | null) => ({ open: (...args: unknown[]) => { opened.push(args); return made as unknown as Window | null } })

  globalThis.fetch = (async () => new Response(JSON.stringify({ ...LINK, url: `${DESK}?project=timing` }), { status: 200 })) as unknown as typeof fetch
  const ok = tab()
  await openHandoff({ project: 'timing' }, opener(ok))
  assert.deepEqual(opened.splice(0), [['', '_blank']])
  assert.equal(ok.opener, null)
  assert.equal(ok.location.href, `${DESK}?project=timing`)
  await openHandoff({ project: 'timing' }, opener(null))
  assert.deepEqual(opened.splice(0), [['', '_blank'], [`${DESK}?project=timing`, '_blank', 'noopener']], 'a blocked pop-up opens the link directly')

  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, error: { code: 'studio.failed', message: 'Studio failed' } }), { status: 500 })) as unknown as typeof fetch
  const failing = tab()
  await assert.rejects(openHandoff({ project: 'timing' }, opener(failing)), /Studio failed/)
  assert.equal(failing.closed, true)
  assert.equal(failing.location.href, '')
})

test('the Factor and Strategy pages offer AI optimise and, on a failed Run, AI fix through the hand-off', () => {
  const SRC = resolve(process.cwd(), 'studio-app/src')
  const factor = readFileSync(resolve(SRC, 'pages/Factor.tsx'), 'utf8')
  assert.match(factor, /\{ label: uiText\("AI optimise"\), onClick: \(\) => handoff\.open\(pageHandoff\(project, study\.run\.studyId, runRow \?\? \{ id: study\.run\.id \}, 'optimise'\)\) \}/)
  assert.match(factor, /runRow\?\.status === 'failed' \? \[\{ label: uiText\('AI fix'\), onClick: \(\) => handoff\.open\(pageHandoff\(project, study\.run\.studyId, runRow, 'fix'\)\) \}\]/)
  const strategy = readFileSync(resolve(SRC, 'pages/portfolio/Portfolio.tsx'), 'utf8')
  assert.match(strategy, /\{ label: uiText\("AI optimise"\), onClick: \(\) => handoff\.open\(pageHandoff\(project, run\?\.studyId, runRow \?\? \(run\?\.id \? \{ id: run\.id \} : null\), 'optimise'\)\) \}/)
  assert.match(strategy, /runRow\?\.status === 'failed' \? \[\{ label: uiText\('AI fix'\), onClick: \(\) => handoff\.open\(pageHandoff\(project, run\?\.studyId, runRow, 'fix'\)\) \}\]/)
  for (const page of [factor, strategy]) assert.match(page, /\{handoff\.error && <p className="small sig" role="alert">\{handoff\.error\}<\/p>\}/)
})
