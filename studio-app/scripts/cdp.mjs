// Shared by the route smoke test and computed-style snapshots. Node 22, no npm dependencies.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
const WORKSPACE_VIEWS = ['factors', 'runs', 'strategies', 'attention', 'settings', 'knowledge', 'assistant', 'projects', 'data-intake', 'tuning', 'research']
const PROJECT_VIEWS = ['project', 'portfolio', 'strategy', 'bookrisk', 'bookstress', 'allocation', 'rl', 'tuning', 'research', 'factor']

function findChrome(explicit = process.env.CHROME_PATH) {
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

class Cdp {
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
    if (exceptionDetails) throw new Error(exceptionDetails.text)
    return result.value
  }
}

export async function routesFor(base) {
  async function get(path) {
    const response = await fetch(base + path)
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
    return response.json()
  }
  const summary = await get('/api/v1/workspace')
  const { rows: runs } = await get('/api/v1/runs?offset=0&limit=200')
  if (!Array.isArray(summary.projects) || !Array.isArray(runs)) throw new Error('Invalid Studio route inventory')
  const routes = WORKSPACE_VIEWS.map((view) => ({ query: `?view=${view}`, scope: 'workspace' }))
  for (const project of summary.projects ?? []) {
    const id = encodeURIComponent(project.id)
    for (const view of PROJECT_VIEWS) routes.push({ query: `?view=${view}&id=${id}`, scope: 'project' })
    routes.push({ query: `?view=compare&project=${id}`, scope: 'project' })
    // One Run page per lane the Project published.
    const lanes = new Map()
    for (const run of runs) if (run.project?.id === project.id && !lanes.has(run.lane)) lanes.set(run.lane, run.id)
    for (const run of lanes.values()) routes.push({ query: `?view=run&project=${id}&id=${encodeURIComponent(run)}`, scope: 'project' })
  }
  return routes
}

export function launchChrome(profile, chromePath) {
  return spawn(findChrome(chromePath), [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' })
}

export async function openPage(profile) {
  const port = await waitFor(() => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0], 'Chrome DevTools port', 30_000)
  const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), 'a Chrome page', 30_000)
  const page = await Cdp.open(target.webSocketDebuggerUrl)
  for (const method of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await page.send(method)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  return page
}
