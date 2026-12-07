import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ActionsProvider } from '../src/actions/ActionsContext'
import type { FactorDiagnostics, ProjectSnapshot, WorkspaceSummary } from '../src/api'
import { setLanguage } from '../src/i18n'
import { FactorEditor } from '../src/pages/FactorEditor'

/** Check identical source in two editors. Only the first owns the in-flight response. */
export async function verify() {
  setLanguage('en')
  const root = createRoot(document.body.appendChild(document.createElement('main')))
  const original = window.fetch
  const workspace = { actions: { enabled: true, token: 'fixture', tokenHeader: 'X-Test', catalog: '' } } as WorkspaceSummary
  let finish!: () => void
  let requested = false
  let rereads = 0
  const pending = new Promise<void>(resolve => { finish = resolve })
  const sessions = ['one', 'two'].map(session => ({ session, available: true }))
  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://fixture.invalid')
    let data: unknown
    if (url.pathname === '/api/v1/actions' && init?.method !== 'POST') {
      data = { actions: [{ id: 'experiment.evaluate', targets: [{ project: 'p', sessions }] }] }
    } else if (url.pathname === '/api/v1/candidate') {
      if (requested && url.searchParams.get('session') === 'one') rereads++
      data = { source: 'x', sha256: 'same', bytes: 1, path: 'candidate.py', editable: true }
    } else if (url.pathname === '/api/v1/actions/preview') data = { actionId: 'session.check', project: 'p', params: { session: 'one' }, commandHash: 'h' }
    else if (url.pathname === '/api/v1/actions') data = { jobId: 'j' }
    else if (url.pathname === '/api/v1/jobs/j') {
      requested = true
      await pending
      data = { status: 'succeeded', result: { data: { status: 'passed' } } }
    } else throw new Error('Unexpected fixture request: ' + url.pathname)
    return new Response(JSON.stringify({ ok: true, data }))
  }
  const render = (session: string, run: string) => {
    const studyId = 'factor'
    const project = { id: 'p', sessions: [{ id: session, studyId }], runs: [], studies: [] } as unknown as ProjectSnapshot
    const study = { run: { id: run, studyId }, dataset: { id: 'd', universe: [] }, predictionUniverse: { predictionAssets: [] }, protocol: { horizons: [], splits: { splits: {} } }, summary: {} } as unknown as FactorDiagnostics
    flushSync(() => root.render(<ActionsProvider workspace={workspace} routeKey="factor" go={() => {}} refresh={() => {}}><FactorEditor project={project} study={study} /></ActionsProvider>))
  }
  const badge = () => document.querySelector('.ck[role=status]')?.textContent
  const until = async (check: () => boolean, message: string) => {
    const end = Date.now() + 4000
    while (!check()) {
      if (Date.now() > end) throw new Error(message + ': ' + badge())
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  try {
    render('one', 'r1')
    await until(() => badge() === 'Not checked', 'first candidate not loaded')
    document.querySelector<HTMLButtonElement>('button[aria-label="Check"]')!.click()
    await until(() => requested && badge() === 'Checking…', 'check never started')
    render('one', 'r2')
    if (badge() !== 'Checking…') throw new Error('Switching evidence Run lost the in-flight check')
    render('two', 'r3')
    await until(() => badge() === 'Not checked', 'second Session inherited the first check')
    finish()
    await until(() => rereads > 0, 'first check did not re-read its file')
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    if (badge() !== 'Not checked') throw new Error('Late verdict attached to the second Session')
  } finally {
    finish()
    root.unmount()
    window.fetch = original
  }
}
