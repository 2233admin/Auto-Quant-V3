// Capture the built Studio from an already running read-only server, e.g.
// node scripts/style-snapshot.mjs --url http://127.0.0.1:8781 --out baseline.json
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { launchChrome, openPage, routesFor, waitFor } from './cdp.mjs'

const { values: opts } = parseArgs({ options: {
  url: { type: 'string' }, out: { type: 'string' }, theme: { type: 'string', default: 'both' },
  lang: { type: 'string', default: 'zh' }, chrome: { type: 'string' },
  routes: { type: 'string', multiple: true }, // Optional query substrings for diagnosis; omit for acceptance.
} })
if (!opts.url || !opts.out || !['both', 'light', 'dark'].includes(opts.theme) || !['zh', 'en'].includes(opts.lang)) {
  throw new Error('Usage: --url <server> --out <file.json> [--theme dark|light|both] [--lang zh|en] [--chrome <path>] [--routes <query substring>]')
}
const base = new URL(opts.url).origin
const sides = ['top', 'right', 'bottom', 'left']
const properties = [
  'display', 'position', 'box-sizing', 'width', 'height', ...sides.flatMap(s => [`margin-${s}`, `padding-${s}`,
    ...['width', 'style', 'color'].map(p => `border-${s}-${p}`)]),
  ...['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(p => `border-${p}-radius`),
  'background-color', 'background-image', 'color', 'font-family', 'font-size', 'font-weight', 'line-height',
  'letter-spacing', 'text-transform', 'font-style', 'gap', 'grid-template-columns', 'flex-direction', 'align-items',
  'justify-content', 'opacity', 'clip-path', 'box-shadow', 'outline-style', 'text-overflow', 'white-space',
  'overflow-x', 'overflow-y', 'visibility', 'z-index',
]
const pseudo = ['content', 'width', 'height', 'background']

// Runs in the document. Intern repeated rows locally (a large SVG or table has many identical styles).
function collect(properties, pseudo) {
  const paths = new Map(), siblings = new Map(), styles = [], ids = new Map(), elements = {}
  for (const el of document.querySelectorAll('*')) {
    const parent = el.parentElement, tag = el.localName
    if (!siblings.has(parent)) siblings.set(parent, new Map())
    const counts = siblings.get(parent), n = (counts.get(tag) ?? 0) + 1
    counts.set(tag, n)
    const path = (parent ? paths.get(parent) + '>' : '') + `${tag}:nth-of-type(${n})`
    paths.set(el, path)
    if (!(el.offsetWidth > 0 || el.getClientRects().length)) continue
    const computed = getComputedStyle(el), row = properties.map(p => computed.getPropertyValue(p))
    for (const selector of ['::before', '::after']) {
      const style = getComputedStyle(el, selector)
      row.push(...pseudo.map(p => style.getPropertyValue(p)))
    }
    const key = JSON.stringify(row)
    if (!ids.has(key)) { ids.set(key, styles.length); styles.push(row) }
    elements[path] = ids.get(key)
  }
  return { destination: location.pathname + location.search + location.hash, styles, elements }
}

// After the initial response and route readiness the shell polls this endpoint every 30s.
// A new poll is background activity, not a route load. Never exclude an already pending request.
const refreshUrls = new Set([base + '/api/v1/workspace'])

class ColdWorkspaceTimeout extends Error {}

async function capture(page, route, theme) {
  // End the previous document before subscribing: its late poll/abort events do not
  // belong to this route and must not leave an orphan request in its idle tracker.
  await page.send('Page.navigate', { url: 'about:blank' })
  await waitFor(() => page.evaluate("location.href === 'about:blank' && document.readyState === 'complete'"), 'blank document')
  const pending = new Map(), errors = []
  let activity = Date.now(), pageReady = false, workspaceReceived = false
  const off = page.on(({ method, params: p }) => {
    if (method === 'Network.requestWillBeSent') {
      if (pageReady && workspaceReceived && p.request.method === 'GET' && refreshUrls.has(p.request.url)) return
      pending.set(p.requestId, p.request.url)
      activity = Date.now()
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      if (pending.delete(p.requestId)) activity = Date.now()
    } else if (method === 'Network.responseReceived') {
      if (p.response.status >= 400) errors.push(`${p.response.status} ${p.response.url}`)
      else if (p.response.status >= 200 && refreshUrls.has(pending.get(p.requestId))) workspaceReceived = true
    } else if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)
  })
  try {
    const url = base + '/' + route.query
    const nav = await page.send('Page.navigate', { url })
    if (nav.errorText) throw new Error(nav.errorText)
    // A non-Factor Run replaces its URL with the lane page. Verify the *document navigation*,
    // not location.href, so that the destination may settle without accepting the previous document.
    const ready = `performance.getEntriesByType('navigation')[0]?.name === ${JSON.stringify(url)} && document.readyState === 'complete' && document.querySelector('h1,h2') !== null && !document.querySelector('.st--loading,.updated.is-loading')`
    await waitFor(() => page.evaluate(ready), `rendered heading on ${route.query}`)
    pageReady = true
    const settle = async () => {
      await page.evaluate('document.fonts.ready.then(() => true)')
      activity = Date.now()
      await waitFor(async () => workspaceReceived && !pending.size && Date.now() - activity >= 1000 && await page.evaluate(ready), `network idle on ${route.query}`)
    }
    await settle()
    if (route.query === '?view=tuning') {
      // Studio pins the first Project that *arrives*, not the first in the final sorted list.
      // Select the first settled card through the UI so the detail panel is comparable.
      await page.evaluate("document.querySelector('.tn-objects li button')?.click()")
      await settle()
    }
    if (errors.length) throw new Error(errors.join('\n'))
    const state = await page.evaluate('[document.documentElement.dataset.theme, document.documentElement.dataset.fx, document.documentElement.lang, innerWidth, innerHeight]')
    if (state.join() !== [theme, '0', opts.lang === 'zh' ? 'zh-CN' : 'en', 1440, 900].join()) throw new Error(`Unexpected page state: ${state}`)
    return await page.evaluate(`(${collect})(${JSON.stringify(properties)}, ${JSON.stringify(pseudo)})`)
  } catch (e) {
    const location = await page.evaluate('location.href').catch(() => '<unavailable>')
    const pendingUrls = [...pending.values()]
    const cold = !errors.length && pendingUrls.length > 0 && pendingUrls.every(url => refreshUrls.has(url)) && e.message.startsWith('Timed out waiting for')
    const Failure = cold ? ColdWorkspaceTimeout : Error
    throw new Failure(`${theme} ${route.query}: ${e.message}; location: ${location}; workspace received: ${workspaceReceived}; pending: ${JSON.stringify([...pending])}; errors: ${errors.join('; ')}`, { cause: e })
  } finally { off() }
}

async function captureTheme(routes, theme) {
  const profile = mkdtempSync(join(tmpdir(), 'aq-styles-')), result = {}
  let chrome, page
  try {
    chrome = launchChrome(profile, opts.chrome)
    page = await openPage(profile)
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${JSON.stringify(base)}) {localStorage.setItem('aq-motion','off');localStorage.setItem('aq-language','${opts.lang}');localStorage.setItem('aq-studio-theme','${theme}')}` })
    for (const route of routes) {
      let record
      try { record = await capture(page, route, theme) } catch (error) {
        if (!(error instanceof ColdWorkspaceTimeout)) throw error
        // A refresh can abort even the first GET on a cold cache. Leave the polling document,
        // warm the server without that timer, then retry this route once with all checks intact.
        console.warn(`${error.message}; prewarming and retrying once`)
        await page.send('Page.navigate', { url: 'about:blank' })
        await waitFor(() => page.evaluate("location.href === 'about:blank' && document.readyState === 'complete'"), 'blank document')
        const warm = await fetch(base + '/api/v1/workspace', { signal: AbortSignal.timeout(300_000) })
        if (!warm.ok) throw new Error(`Workspace prewarm: HTTP ${warm.status}`)
        await warm.json()
        record = await capture(page, route, theme)
      }
      console.log(theme, route.query, record.destination, Object.keys(record.elements).length)
      result[route.query] = record
    }
    return result
  } finally {
    page?.ws.close(); chrome?.kill()
    await sleep(500)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

const inventory = await routesFor(base)
const routes = opts.routes ? inventory.filter(r => opts.routes.some(part => r.query.includes(part))) : inventory
if (!routes.length) throw new Error('No matching Studio routes')
const themes = opts.theme === 'both' ? ['dark', 'light'] : [opts.theme]
// The real workspace verifies run artifacts on request. Do not compete with its own refresh pollers.
const captures = []
for (const theme of themes) captures.push(await captureTheme(routes, theme))
const columns = [...properties, ...['::before', '::after'].flatMap(s => pseudo.map(p => `${s}.${p}`))]
writeFileSync(opts.out, JSON.stringify({ language: opts.lang, columns, themes: Object.fromEntries(themes.map((t, i) => [t, captures[i]])) }) + '\n')
console.log(`${routes.length} routes × ${themes.join('+')} saved to ${opts.out}`)
