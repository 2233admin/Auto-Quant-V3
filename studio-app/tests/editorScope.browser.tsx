import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ActionsProvider } from '../src/actions/ActionsContext'
import type { FactorDiagnostics, ProjectSnapshot, RunRow, WorkspaceSummary } from '../src/api'
import { setLanguage } from '../src/i18n'
import { FactorEditor } from '../src/pages/FactorEditor'
import { AnalysisParameters } from '../src/pages/AnalysisParameters'
import { defaultAnalysis } from '../src/pages/ideaEditor'
import { IcDistribution } from '../src/pages/IcDistribution'
import { FactorTearSheet } from '../src/pages/FactorTearSheet'
import { icStudy, tearStudy } from './tearSheetFixture'
import { NewIdeaDialog } from '../src/pages/NewIdeaDialog'
import { IdeaVerdict } from '../src/pages/IdeaVerdict'
import type { Idea } from '../src/actions/ideaApi'
import { emptyFilters, RunFilters } from '../src/library/RunFilters'
import type { HistoryRun } from '../src/library/runHistoryApi'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function menu(label: string) {
  const trigger = document.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`)
  check(trigger && trigger.getAttribute('aria-expanded') === 'false', `${label}: missing closed trigger`)
  flushSync(() => trigger.click())
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '')
  check(trigger.getAttribute('aria-expanded') === 'true' && list?.getAttribute('role') === 'listbox', `${label}: no expanded listbox`)
  const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')]
  const names = options.map(option => {
    const copy = option.cloneNode(true) as HTMLElement
    copy.querySelectorAll('[aria-hidden="true"]').forEach(el => el.remove())
    return copy.textContent!.trim()
  })
  return { list, names, choose(name: string) {
    const option = options[names.indexOf(name)]
    check(option, `${label}: missing ${name} in ${names.join(', ')}`)
    flushSync(() => option.click())
    check(trigger.getAttribute('aria-expanded') === 'false' && !list.isConnected, `${label}: choosing ${name} did not close the popup`)
  } }
}

function AnalysisChoice({ counts }: { counts?: number[] }) {
  const [value, setValue] = useState(defaultAnalysis)
  return <><AnalysisParameters value={value} onChange={setValue} onInspect={() => {}} inspectReason={null} groups={{ choices: counts }} />
    <output>{typeof value.quantiles}:{value.quantiles}</output></>
}

/** Portalled options are absent from SSR. Exercise the consumer, including its result, in the smoke browser. */
function verifyChoices(render: (node: ReactNode) => void) {
  for (const counts of [undefined, [3, 5, 10, 20]]) {
    render(<AnalysisChoice key={String(counts)} counts={counts} />)
    const groups = menu('Tear-sheet groups')
    const expected = ['3 groups (default)', '5 groups', '10 groups', ...(counts ? ['20 groups'] : [])]
    check(groups.names.join('|') === expected.join('|'), `Group choices: ${groups.names}`)
    groups.choose(counts ? '20 groups' : '5 groups')
    check(document.querySelector('output')?.textContent === (counts ? 'number:20' : 'number:5'), 'Group count must update the analysis draft as a number')
  }

  for (const [label, study, View, marker] of [
    ['IC distribution split', icStudy(), IcDistribution, '0.9877'],
    ['Tear sheet split', tearStudy(), FactorTearSheet, '0.8889'],
  ] as const) {
    render(<View study={study} />)
    const sealed = menu(label)
    check(sealed.names.join('|') === 'Train|Validation', `${label}: sealed options ${sealed.names}`)
    sealed.choose('Train')
    const audited = { ...study, protocol: { ...study.protocol, testRole: 'visible-diagnostic' as const } }
    render(<View key="audited" study={audited} />)
    check(!document.body.textContent?.includes(marker), `${label}: audit data drawn before selection`)
    menu(label).choose('Test audit')
    check(document.body.textContent?.includes(marker), `${label}: selecting Test audit did not draw the published evidence`)
  }

  const runs = ['current-run', 'previous-run'].map(id => ({ id, studyId: 'factor', status: 'succeeded' } as RunRow))
  const idea = { bindings: [], hypothesis: 'Question?', evidence: null } as unknown as Idea
  let chosen: string | undefined
  render(<IdeaVerdict project={{ id: 'p', sessions: [], runs } as unknown as ProjectSnapshot} idea={idea} run={runs[0]} runs={runs} study={null} job={null} busy="" onSelectRun={id => { chosen = id }} />)
  menu('Analysis Run').choose('previous-run · Completed · Trial 1')
  check(chosen === 'previous-run', 'Choosing a prior trial must pass its immutable Run id')

  const history = ['Book Risk', 'validation_custom', 'Factor', 'Portfolio'].map((lane, index) => ({
    id: `run-${index}`, lane, assetClass: index === 0 ? 'equity' : 'crypto', project: { id: 'p', name: 'Test' },
    objectKind: 'factor', verdict: 'KEEP',
  } as HistoryRun))
  let filters = { ...emptyFilters, q: 'signal' }
  const showFilters = () => render(<RunFilters rows={history} value={filters} objectList onChange={value => { filters = value }} />)
  showFilters()
  const lanes = menu('Lane')
  check(lanes.names.join('|') === 'All lanes|Factor|Portfolio|Book Risk|validation_custom', `Unexpected lane order: ${lanes.names}`)
  lanes.choose('Book Risk')
  check(filters.lane === 'Book Risk' && filters.q === 'signal', 'Choosing a lane must preserve other filters')
  showFilters()
  const classes = menu('Asset class')
  check(classes.names.join('|') === 'All asset classes|Crypto|Equity', `Unexpected asset classes: ${classes.names}`)
  classes.choose('Crypto')
  check(filters.assetClass === 'crypto' && filters.lane === 'Book Risk', 'Asset class choice lost the lane or used the display label')
}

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
    const dataset = { path: 'staging/btc-hourly', id: 'btc-hourly', frequency: '1h', assetClass: 'crypto', provider: 'p', assets: ['BTC'], sha256: 's', adjustment: 'raw' }
    if (url.pathname === '/api/v1/idea-datasets') data = { datasets: [dataset], unavailable: [], stagingNote: '', stagingCommand: '' }
    else if (url.pathname === '/api/v1/actions' && init?.method !== 'POST') {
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

    const mount = (node: ReactNode) => flushSync(() => root.render(node))
    verifyChoices(mount)
    mount(<ActionsProvider workspace={workspace} routeKey="factors" go={() => {}} refresh={() => {}}><NewIdeaDialog open onClose={() => {}} /></ActionsProvider>)
    const datasetTrigger = () => document.querySelector<HTMLElement>('[role="combobox"][aria-label="Staged dataset"]')
    await until(() => datasetTrigger()?.textContent?.trim() === 'Choose later', 'optional dataset picker never loaded')
    const packages = menu('Staged dataset')
    check(packages.list.querySelector('[role="group"]')?.textContent?.includes('btc-hourly · p'), 'Hourly package not in a dataset group')
    packages.choose('btc-hourly · p')
    check(datasetTrigger()?.textContent?.trim() === 'btc-hourly · p', 'New factor dialog did not retain the hourly package')
  } finally {
    finish()
    root.unmount()
    window.fetch = original
  }
}
