// Shared driver for the Studio browser scripts (route smoke test, surface gallery): finds and launches the system
// Chrome, speaks the DevTools protocol, starts `aq studio serve`, and lists the Studio routes to visit. No npm
// dependency: Node 22's global WebSocket and fetch drive Chrome directly.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export const WORKSPACE_VIEWS = ['factors', 'runs', 'strategies', 'attention', 'settings', 'knowledge', 'assistant', 'projects', 'data-intake', 'tuning', 'research']
export const PROJECT_VIEWS = ['project', 'portfolio', 'strategy', 'bookrisk', 'bookstress', 'allocation', 'rl', 'tuning', 'research', 'factor']

/** `--name value` from an argument list. */
export function option(argv, name) {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

export function findChrome(explicit = process.env.CHROME_PATH) {
  if (explicit) return explicit
  const candidates = process.platform === 'win32'
    ? [
        join(process.env.PROGRAMFILES ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
        join(process.env['PROGRAMFILES(X86)'] ?? 'C:/Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
        join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
        join(process.env['PROGRAMFILES(X86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map((name) => spawnSync('which', [name], { encoding: 'utf8' }).stdout.trim())
  const found = candidates.find((path) => path && existsSync(path))
  if (!found) throw new Error('No Chrome found; pass --chrome <path> or set CHROME_PATH.')
  return found
}

export async function waitFor(check, what, ms = 120_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const value = await check()
      if (value) return value
    } catch {
      // Not ready yet.
    }
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

export class Cdp {
  static async open(url) {
    const cdp = new Cdp(new WebSocket(url))
    await new Promise((ok, fail) => {
      cdp.ws.onopen = ok
      cdp.ws.onerror = () => fail(new Error(`Cannot open ${url}`))
    })
    return cdp
  }

  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = []
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.id && this.pending.has(message.id)) {
        const { ok, fail } = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) fail(new Error(message.error.message))
        else ok(message.result)
      } else if (message.method) {
        for (const listener of this.listeners) listener(message)
      }
    }
  }

  send(method, params = {}) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail }))
  }

  on(listener) {
    this.listeners.push(listener)
    return () => { this.listeners = this.listeners.filter((l) => l !== listener) }
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }

  /** Navigate and wait for the load event (at most 20 s). */
  async navigate(url) {
    const loaded = new Promise((ok) => {
      const off = this.on(({ method }) => {
        if (method === 'Page.loadEventFired') { off(); ok() }
      })
    })
    await this.send('Page.navigate', { url })
    await Promise.race([loaded, sleep(20_000)])
  }

  close() {
    this.ws.close()
  }
}

/**
 * `aq studio serve` on a Workspace, run from this checkout (its code and built bundle, whichever Workspace it serves);
 * resolves once its API answers. `allowActions` lets dialogs fetch their previews.
 */
export async function startStudio({ workspace, port, allowActions = false }) {
  const base = `http://127.0.0.1:${port}`
  const checkout = join(import.meta.dirname, '..', '..')
  const args = ['run', '--project', checkout, 'aq', 'studio', 'serve', workspace, '--port', String(port), '--no-open', ...(allowActions ? ['--allow-actions'] : [])]
  const server = spawn('uv', args, {
    cwd: workspace,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  server.stdout.on('data', (chunk) => { log += chunk })
  server.stderr.on('data', (chunk) => { log += chunk })
  const stop = () => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' })
    else server.kill('SIGTERM')
  }
  try {
    await waitFor(async () => (await fetch(`${base}/api/v1/workspace`)).ok, `aq studio serve on ${base}`, 300_000)
  } catch (error) {
    stop()
    throw new Error(`${error.message}\n${log}`)
  }
  return { base, stop }
}

/**
 * Headless Chrome on a throwaway profile. `page()` is its first tab; `newPage()` opens a page in a window of its own, so
 * it stays the visible tab there and keeps painting (a background tab gets no animation frames).
 */
export async function launchChrome({ chrome } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'aq-chrome-'))
  const proc = spawn(findChrome(chrome), [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' })
  let browser
  const close = async () => {
    await browser?.then((b) => b.close(), () => {})
    proc.kill()
    await sleep(500)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
    const port = await waitFor(() => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0], 'Chrome DevTools port', 30_000)
    const devtools = `http://127.0.0.1:${port}`
    return {
      close,
      async page() {
        const target = await waitFor(async () => (await (await fetch(`${devtools}/json/list`)).json()).find((t) => t.type === 'page'), 'a Chrome page', 30_000)
        return Cdp.open(target.webSocketDebuggerUrl)
      },
      async newPage() {
        browser ??= fetch(`${devtools}/json/version`).then((r) => r.json()).then((v) => Cdp.open(v.webSocketDebuggerUrl))
        const { targetId } = await (await browser).send('Target.createTarget', { url: 'about:blank', newWindow: true })
        return Cdp.open(`ws://127.0.0.1:${port}/devtools/page/${targetId}`)
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

/**
 * Every Studio route worth visiting on a Workspace: the Workspace pages, each Project's pages and Run comparison, and
 * one Run page per lane the Project published. `name` is a filesystem-safe id for the route.
 */
export async function studioRoutes(base) {
  const summary = await (await fetch(`${base}/api/v1/workspace`)).json()
  const runs = (await (await fetch(`${base}/api/v1/runs?offset=0&limit=200`)).json()).rows ?? []
  const routes = WORKSPACE_VIEWS.map((view) => ({ query: `?view=${view}`, scope: 'workspace', name: view }))
  for (const project of summary.projects ?? []) {
    const id = encodeURIComponent(project.id)
    for (const view of PROJECT_VIEWS) routes.push({ query: `?view=${view}&id=${id}`, scope: 'project', project: project.id, name: `${view}--${project.id}` })
    routes.push({ query: `?view=compare&project=${id}`, scope: 'project', project: project.id, name: `compare--${project.id}` })
    const lanes = new Map()
    for (const run of runs) if (run.project?.id === project.id && !lanes.has(run.lane)) lanes.set(run.lane, run.id)
    for (const [lane, run] of lanes) routes.push({ query: `?view=run&project=${id}&id=${encodeURIComponent(run)}`, scope: 'project', project: project.id, name: `run-${lane}--${project.id}` })
  }
  for (const route of routes) route.name = route.name.replace(/[^A-Za-z0-9._-]+/g, '-').toLowerCase()
  return routes
}
