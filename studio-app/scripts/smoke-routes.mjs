// Route smoke test for the built Studio against a real `aq studio serve`.
//
// Starts the server on the given Workspace (default: the repository's sample desk), opens every Studio route in the
// system Chrome over the DevTools protocol, and fails on: an uncaught page error or console error, an /api/ response of
// 400 or above, a route that never leaves "Loading…", horizontal page overflow at 1440x900, the "Could not load" error
// state, or a Workspace-level page whose empty state claims "No evidence in this Project". No npm dependency: Node 22's
// global WebSocket and fetch drive Chrome directly.
//
//   node scripts/smoke-routes.mjs [--workspace <dir>] [--port 8799] [--chrome <path>]
//   CHROME_PATH=... node scripts/smoke-routes.mjs
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { launchChrome, openPage, routesFor, waitFor } from './cdp.mjs'
import { runControlProbe } from './smoke-controls.mjs'

const argv = process.argv.slice(2)
const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined }
const workspace = resolve(arg('workspace') ?? join(import.meta.dirname, '..', '..'))
const port = Number(arg('port') ?? 8799)
const base = `http://127.0.0.1:${port}`
const NO_EVIDENCE = 'No evidence in this Project'
const COULD_NOT_LOAD = 'Could not load this Project'

const CHECK = `(async () => {
  const end = Date.now() + 15000
  while (Date.now() < end && (document.querySelector('.st--loading') || !document.querySelector('h1, h2'))) {
    await new Promise((r) => setTimeout(r, 100))
  }
  return {
    heading: document.querySelector('h1, h2')?.textContent.trim() ?? null,
    stillLoading: !!document.querySelector('.st--loading'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    titles: [...document.querySelectorAll('.st-title')].map((n) => n.textContent.trim()),
    couldNotLoad: document.body.innerText.includes(${JSON.stringify(COULD_NOT_LOAD)}),
  }
})()`

async function checkRoute(page, route) {
  const problems = []
  const stop = page.on(({ method, params }) => {
    if (method === 'Runtime.exceptionThrown') {
      problems.push(`page error: ${params.exceptionDetails.exception?.description?.split('\n')[0] ?? params.exceptionDetails.text}`)
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      problems.push(`console error: ${params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 160)}`)
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error' && !/favicon/.test(params.entry.url ?? '')) {
      problems.push(`browser error: ${params.entry.text.slice(0, 160)}`)
    } else if (method === 'Network.responseReceived' && params.response.url.includes('/api/') && params.response.status >= 400) {
      problems.push(`HTTP ${params.response.status} ${params.response.url.replace(base, '')}`)
    }
  })
  const loaded = new Promise((ok) => {
    const off = page.on(({ method }) => {
      if (method === 'Page.loadEventFired') { off(); ok() }
    })
  })
  await page.send('Page.navigate', { url: `${base}/${route.query}` })
  await Promise.race([loaded, sleep(20_000)])
  const state = await page.evaluate(CHECK)
  await sleep(300)
  stop()
  if (!state.heading) problems.push('no page heading')
  if (state.stillLoading) problems.push('still loading after 15 s')
  if (state.overflow > 1) problems.push(`horizontal overflow ${state.overflow}px at 1440px`)
  if (state.couldNotLoad) problems.push(`shows "${COULD_NOT_LOAD}"`)
  if (route.scope === 'workspace' && state.titles.includes(NO_EVIDENCE)) problems.push(`Workspace page says "${NO_EVIDENCE}"`)
  return { heading: state.heading, problems }
}

async function main() {
  const server = spawn('uv', ['run', 'aq', 'studio', 'serve', workspace, '--port', String(port), '--no-open'], {
    cwd: workspace,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverLog = ''
  server.stdout.on('data', (chunk) => { serverLog += chunk })
  server.stderr.on('data', (chunk) => { serverLog += chunk })
  const profile = mkdtempSync(join(tmpdir(), 'aq-smoke-'))
  let chrome
  try {
    await waitFor(async () => (await fetch(`${base}/api/v1/workspace`)).ok, `aq studio serve on ${base}`, 300_000).catch((error) => {
      throw new Error(`${error.message}\n${serverLog}`)
    })
    chrome = launchChrome(profile, arg('chrome'))
    const page = await openPage(profile)
    // English copy makes the catalogue headline checkable by its exact text.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('aq-language', 'en') } catch {}" })

    const routes = await routesFor(base)
    const failures = []
    for (const route of routes) {
      const { heading, problems } = await checkRoute(page, route)
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${route.query}  ${heading ?? ''}`)
      for (const problem of problems) console.log(`       ${problem}`)
      if (problems.length) failures.push(route.query)
    }
    // Exercise React reconciliation in an isolated page; the fixture never sends an action to Studio.
    await page.send('Page.navigate', { url: 'about:blank' })
    const require = createRequire(import.meta.url)
    const { buildSync } = createRequire(require.resolve('vite/package.json'))('esbuild')
    const bundle = buildSync({ entryPoints: [join(import.meta.dirname, '../tests/editorScope.browser.tsx')], bundle: true, write: false, globalName: 'editorScope', jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' } })
    await page.evaluate(bundle.outputFiles[0].text)
    const scopeError = await page.evaluate('editorScope.verify().then(() => null, e => String(e))')
    if (scopeError) throw new Error(scopeError)
    console.log('ok   candidate check remains with its editor after navigation')
    await runControlProbe(page)
    page.ws.close()
    console.log(`\n${routes.length - failures.length}/${routes.length} routes passed`)
    process.exitCode = failures.length ? 1 : 0
  } finally {
    chrome?.kill()
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' })
    else server.kill('SIGTERM')
    await sleep(500)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
