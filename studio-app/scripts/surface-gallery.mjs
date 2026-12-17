// Surface gallery for a Studio UI review: opens every route, and every secondary surface on it (menus, filter panels,
// column choosers, dialogs, drawers, popovers, the command palette), at the review widths and writes one browsable
// index.html of screenshots beside the PNGs.
//
// The DOM is the registry. An element that opens a secondary surface carries data-surface="<id>"; triggers that share an
// id open the same surface, so only the first visible one is clicked. Help "?" popovers also carry
// data-surface-kind="help" and are skipped unless --include-help. data-surface-scope="shell" marks a surface of the shell
// (palette, Display, New factor) that looks the same on every route: it is captured once per width, under "全局外壳".
//
// Coverage: every dialog, [role=dialog|alertdialog|menu|listbox], [popover] or drawer that never became visible while a
// route was walked (at any width) is listed as an unreached surface: an opener without data-surface, or one that cannot
// be opened from that route. Exit 1 when a surface did not open or close, a page did not load, or a surface is unreached.
//
// Page shots are full-page (6000 px tall at most); surface shots are the viewport. Nothing is pictured while it still
// says "Loading…": that is a failure. A Studio timeout gets one more try; a refused action preview is a failure.
// Without --url the gallery starts `aq studio serve --allow-actions` from this checkout; --url must be such a Studio
// too (a Vite dev proxy has another origin, so Studio refuses its action previews).
//
//   node scripts/surface-gallery.mjs [--url <origin> | --workspace <dir> [--port 8798]] [--widths 1440,1280,900,800]
//     [--lang zh-CN|en] [--theme dark|light] [--routes factors,runs,factor,...] [--projects <id>,...] [--include-help] [--out <dir>]
//     [--concurrency 2] [--chrome <path>]
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { launchChrome, option, startStudio, studioRoutes } from './cdp.mjs'
import { failureLines, renderGallery, summarize } from './gallery-page.mjs'

const argv = process.argv.slice(2)
const arg = (name) => option(argv, name)
const widths = (arg('widths') ?? '1440,1280,900,800').split(',').map(Number).filter((w) => w > 0)
const lang = arg('lang') ?? 'zh-CN'
const theme = arg('theme') === 'light' ? 'light' : 'dark'
const includeHelp = argv.includes('--include-help')
const concurrency = Math.max(1, Number(arg('concurrency') ?? 2))
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const out = resolve(arg('out') ?? join(process.platform === 'win32' ? 'D:\\tmp' : tmpdir(), 'studio-gallery', stamp))
// Studio is a desktop app (DESIGN.md: 1280-1920 wide); every width is a desktop window this tall.
const HEIGHT = 900
const ROUTE_MS = 180_000
const FULL_MAX = 6000

/** Injected into every document: finds triggers and surfaces and reads what is open. Runs in the page. */
function pageHelpers() {
  const SURFACES = 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [popover]'
  let next = 0
  const gid = (el) => (el.dataset.galleryId ??= String(++next))
  const text = (value) => (value ?? '').trim().replace(/\s+/g, ' ')
  const visible = (el) => {
    if (!el.isConnected || (el.tagName === 'DIALOG' && !el.open)) return false
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const isDrawer = (el) => [...el.classList].some((c) => /(^|-)drawer$/.test(c))
  const describe = (el) => (el ? `${el.tagName.toLowerCase()}${el.classList[0] ? `.${el.classList[0]}` : ''} "${text(el.textContent).slice(0, 30)}"` : 'nothing')
  const keyed = () => {
    const seen = new Map()
    // A drawer is matched by class name; a part of a dialog named like one (.assistant--drawer) belongs to that dialog.
    const drawers = [...document.querySelectorAll('[class*="drawer"]')].filter((el) => isDrawer(el) && !el.parentElement?.closest(SURFACES))
    const all = [...new Set([...document.querySelectorAll(SURFACES), ...drawers])]
    return all.map((el) => {
      const scope = el.closest('main') ? 'main' : el.closest('aside') ? 'aside' : el.closest('header') ? 'header' : 'body'
      const role = el.getAttribute('role')
      const by = el.getAttribute('aria-labelledby')
      const label = text(el.getAttribute('aria-label') ?? (by ? document.getElementById(by)?.textContent : '')).slice(0, 60)
      let key = `${scope} ${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ''}${el.classList[0] ? `.${el.classList[0]}` : ''}${label ? ` "${label}"` : ''}`
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      if (n > 1) key += ` #${n}`
      return { el, key }
    })
  }
  const find = ({ ref, id, label }) => {
    const byRef = document.querySelector(`[data-gallery-id="${ref}"]`)
    if (byRef && visible(byRef)) return byRef
    return [...document.querySelectorAll('[data-surface]')].find((el) => el.dataset.surface === id && visible(el) && labelOf(el) === label) ?? null
  }
  const labelOf = (el) => text(el.getAttribute('aria-label') || el.textContent || el.title).slice(0, 80)
  const disabledWhy = (el) => {
    if (!el.disabled && el.getAttribute('aria-disabled') !== 'true') return null
    const why = el.getAttribute('aria-describedby')?.split(' ').map((id) => text(document.getElementById(id)?.textContent)).join(' ')
    return text(el.title || why) || 'disabled'
  }
  // Studio's loading copy, and the errors that mean a screenshot would show the harness's trouble rather than the UI.
  const LOADING = new Set(['Loading…', '加载中…'])
  const TIMEOUT = /[^\n]*(?:Studio timed out|Studio 超时)[^\n]*/
  const REFUSED = /[^\n]*(?:Cross-origin request refused|action token was rejected|操作令牌被拒绝|Host header is not allowed)[^\n]*/
  const loading = () => [...document.querySelectorAll('.st--loading')].some(visible) || document.body.innerText.split('\n').some((line) => LOADING.has(line.trim()))
  window.__gallery = {
    /** Until the page has left "Loading…" and shows a heading (`ms` at most: several widths load at once). */
    async ready(ms = 30000) {
      const end = Date.now() + ms
      while (Date.now() < end && (loading() || !document.querySelector('h1, h2'))) await new Promise((r) => setTimeout(r, 100))
      return { title: document.title, heading: !!document.querySelector('h1, h2'), loading: loading() }
    },
    /** The window height at which neither the page nor a pane in it scrolls vertically. */
    fullHeight() {
      let extra = document.scrollingElement.scrollHeight - innerHeight
      for (const el of document.querySelectorAll('body *')) {
        if (el.scrollHeight <= el.clientHeight + 1 || !/(auto|scroll)/.test(getComputedStyle(el).overflowY) || !visible(el)) continue
        extra = Math.max(extra, el.scrollHeight - el.clientHeight)
      }
      return innerHeight + Math.max(0, Math.ceil(extra))
    },
    /** Whether the page still says "Loading…", and the first Studio timeout or refused action it shows. */
    health() {
      const all = document.body.innerText
      return { loading: loading(), timeout: TIMEOUT.exec(all)?.[0].trim().slice(0, 160) ?? null, refused: REFUSED.exec(all)?.[0].trim().slice(0, 160) ?? null }
    },
    /** Until nothing says "Loading…" (`ms` at most); whether it had to wait. A section can start loading late. */
    async loaded(ms = 10000) {
      const end = Date.now() + ms
      let waited = false
      while (Date.now() < end && loading()) {
        waited = true
        await new Promise((r) => setTimeout(r, 100))
      }
      return waited
    },
    /** Until fonts are in and finite animations have finished (3 s at most), then two frames. */
    async still() {
      const atMost = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(r, ms))])
      await atMost(document.fonts?.ready, 3000)
      const end = Date.now() + 3000
      const moving = () => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity)
      while (Date.now() < end && moving()) await new Promise((r) => setTimeout(r, 50))
      await atMost(new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), 1000)
    },
    surfaces: () => keyed().map(({ el, key }) => ({ key, visible: visible(el) })),
    /** What is open now: visible surfaces, open <details>, and controls whose aria-expanded is true. */
    state() {
      const open = keyed().filter(({ el }) => visible(el)).map(({ key }) => `s:${key}`)
      for (const el of document.querySelectorAll('details[open]')) open.push(`d:${gid(el)}`)
      for (const el of document.querySelectorAll('[aria-expanded="true"]')) open.push(`e:${gid(el)}`)
      return open
    },
    triggers: (help) => [...document.querySelectorAll('[data-surface]')]
      .filter((el) => visible(el) && (help || el.dataset.surfaceKind !== 'help'))
      .map((el) => ({
        ref: gid(el), id: el.dataset.surface, label: labelOf(el),
        kind: el.dataset.surfaceKind === 'help' ? 'help' : 'surface', shell: el.dataset.surfaceScope === 'shell',
        disabled: disabledWhy(el),
      })),
    /** Until the trigger is enabled (ms at most): why it is still disabled, or null. A control is disabled while its data loads. */
    async enabled(trigger, ms) {
      const end = Date.now() + ms
      for (;;) {
        const el = find(trigger)
        const why = el ? disabledWhy(el) : null
        if (!why || Date.now() >= end) return why
        await new Promise((r) => setTimeout(r, 100))
      }
    },
    /** Scrolls the trigger to the middle of the viewport; its centre, and what covers it when something does. */
    aim(trigger) {
      const el = find(trigger)
      if (!el) return null
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      return { x, y, cover: hit && (hit === el || el.contains(hit)) ? null : describe(hit) }
    },
    press(trigger) {
      find(trigger)?.click()
    },
  }
}

const slug = (value) => value.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'surface'
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 6)

async function until(check, ms) {
  const end = Date.now() + ms
  for (;;) {
    if (await check()) return true
    if (Date.now() >= end) return false
    await sleep(100)
  }
}

async function preparePage(browser, width) {
  const page = await browser.newPage()
  for (const method of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await page.send(method)
  page.width = width
  await resize(page, HEIGHT)
  // Every document starts from empty storage plus language and theme, so a route looks the same whichever routes the
  // tab walked before it (pages remember selections, recent Projects and open sections).
  const stored = { 'aq-language': lang.toLowerCase().startsWith('en') ? 'en' : 'zh', 'aq-studio-theme': theme }
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.clear(); sessionStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(k, v) } catch {}\n(${pageHelpers})()`,
  })
  // Requests in flight, so a screenshot waits for the data a click asked for; errors, to say why a page did not load.
  page.inflight = new Set()
  page.errors = []
  page.on(({ method, params }) => {
    if (method === 'Network.requestWillBeSent' && params.type !== 'EventSource') page.inflight.add(params.requestId)
    else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') page.inflight.delete(params.requestId)
    else if (method === 'Runtime.exceptionThrown') page.errors.push(params.exceptionDetails.exception?.description?.split('\n')[0] ?? params.exceptionDetails.text)
    else if (method === 'Log.entryAdded' && params.entry.level === 'error') page.errors.push(`${params.entry.text}${params.entry.url ? ` ${params.entry.url}` : ''}`)
  })
  return page
}

/** Network quiet for 300 ms (8 s at most). */
async function quiet(page) {
  const end = Date.now() + 8000
  let since = Date.now()
  while (Date.now() < end) {
    if (page.inflight.size) since = Date.now()
    else if (Date.now() - since >= 300) break
    await sleep(50)
  }
}

/** Network quiet and no section loading, then fonts and animations. */
async function settle(page) {
  await quiet(page)
  if (await page.evaluate('__gallery.loaded()')) await quiet(page)
  await page.evaluate('__gallery.still()')
}

/** Loads the route; a page that did not load gets one more try, and the shot says what went wrong the first time. */
async function load(page, url) {
  let first = null
  for (;;) {
    page.inflight.clear()
    page.errors = []
    await page.navigate(url)
    await page.evaluate('__gallery.ready()')
    await settle(page)
    // The page as it is screenshot counts: a slow API gets the settle time on top of the 30 s.
    const state = await page.evaluate('__gallery.ready(0)')
    const health = await page.evaluate('__gallery.health()')
    const problems = []
    if (state.loading) problems.push('still loading after 30 s and settling')
    if (!state.heading) problems.push('no page heading')
    if (health.timeout) problems.push(`Studio timed out: ${health.timeout}`)
    if (problems.length && page.errors.length) problems.push(`page error: ${page.errors[0].slice(0, 200)}`)
    if (!problems.length || first) {
      const note = first ? `loaded on the second try; the first: ${first.join('; ')}` : null
      return { title: state.title.replace(/ · AutoQuant Studio$/, ''), problems, note, loading: state.loading }
    }
    first = problems
  }
}

const resize = (page, height) => page.send('Emulation.setDeviceMetricsOverride', { width: page.width, height, deviceScaleFactor: 1, mobile: false })

/**
 * A screenshot of the window, or with `full` of the whole page (FULL_MAX pixels tall at most). Studio's panes scroll on
 * their own, so the window grows until neither the page nor a pane scrolls, and shrinks back after.
 */
async function shoot(page, file, { full = false } = {}) {
  let height = HEIGHT
  for (let i = 0; full && i < 3; i++) {
    const need = Math.min(FULL_MAX, await page.evaluate('__gallery.fullHeight()'))
    if (need <= height) break
    height = need
    await resize(page, height)
    await page.evaluate('__gallery.still()')
  }
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(out, file), Buffer.from(data, 'base64'))
  if (height !== HEIGHT) {
    await resize(page, HEIGHT)
    await page.evaluate('__gallery.still()')
  }
  return file.replaceAll('\\', '/')
}

async function click(page, { x, y }) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

/** A real click at the trigger's centre; through the DOM when something covers it (and the shot says so). */
async function activate(page, trigger) {
  const aimed = await page.evaluate(`__gallery.aim(${JSON.stringify(trigger)})`)
  if (!aimed) return { gone: true }
  if (!aimed.cover) {
    await click(page, aimed)
    return {}
  }
  await page.evaluate(`__gallery.press(${JSON.stringify(trigger)})`)
  return { note: `trigger covered by ${aimed.cover}; clicked through the DOM` }
}

async function escape(page) {
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
}

const readState = async (page) => new Set(await page.evaluate('__gallery.state()'))

/**
 * Click, wait for the surface, screenshot, close (Escape, else the trigger again) and verify it closed. A surface still
 * loading is a failure, not a picture; a Studio timeout gets one more try; a refused action preview is a failure.
 */
async function openAndClose(page, trigger, file, retried = false) {
  const before = await readState(page)
  const first = await activate(page, trigger)
  if (first.gone) return { shot: { problem: 'trigger disappeared before it was clicked' } }
  const notes = first.note ? [first.note] : []
  let added = []
  let removed = []
  const opened = await until(async () => {
    const now = await readState(page)
    added = [...now].filter((p) => !before.has(p))
    removed = [...before].filter((p) => !now.has(p))
    return added.length + removed.length > 0
  }, 3000)
  if (!opened) return { shot: { problem: 'did not open within 3 s', ...(notes.length ? { note: notes.join('; ') } : {}) } }
  // A dialog can load its action preview for a while; it gets the 30 s a page gets.
  await page.evaluate('__gallery.loaded(30000)')
  await settle(page)
  const health = await page.evaluate('__gallery.health()')
  const fault = health.loading ? 'still loading after it opened'
    : health.refused ? `action preview refused: ${health.refused} (use a Studio started with --allow-actions, as the gallery starts by default)`
    : health.timeout ? `Studio timed out: ${health.timeout}` : null
  const shot = health.loading ? {} : { file: await shoot(page, file) }
  const surfaces = await page.evaluate('__gallery.surfaces()')
  const closed = async () => {
    const now = await readState(page)
    return added.every((p) => !now.has(p)) && removed.every((p) => now.has(p))
  }
  await escape(page)
  let ok = await until(closed, 1500)
  if (!ok) {
    const again = await activate(page, trigger)
    ok = !again.gone && (await until(closed, 1500))
    // Disclosure panels close from their toggle; a dialog, menu or popover that ignores Escape is worth a note.
    if (ok && added.some((p) => p.startsWith('s:'))) notes.push('closed by its trigger, not by Escape')
  }
  if (ok) await settle(page)
  if (ok && fault && health.timeout && !health.loading && !health.refused && !retried) {
    const again = await openAndClose(page, trigger, file, true)
    again.shot.note = [...notes, `opened again after: ${fault}`, again.shot.note].filter(Boolean).join('; ')
    return again
  }
  if (notes.length) shot.note = notes.join('; ')
  const problems = [fault, ok ? null : 'did not close (Escape, then the trigger again)'].filter(Boolean)
  if (problems.length) shot.problem = problems.join('; ')
  return { shot, surfaces, reload: !ok }
}

function surfaceEntry(group, id, kind, label) {
  let entry = group.surfaces.find((s) => s.id === id)
  if (!entry) {
    entry = { id, label, kind, shots: {} }
    group.surfaces.push(entry)
  }
  return entry
}

function record(ctx, cover, list, width) {
  for (const { key, visible } of list) {
    const map = key.startsWith('main ') ? cover : ctx.shellCover
    const seen = map.get(key) ?? { widths: new Set(), reached: false }
    seen.widths.add(width)
    if (visible) seen.reached = true
    map.set(key, seen)
  }
}

async function walkRoute(ctx, page, width, route) {
  const group = ctx.groups.get(route.name)
  const cover = ctx.cover.get(route.name)
  const url = `${ctx.base}/${route.query}`
  mkdirSync(join(out, route.name), { recursive: true })
  const loaded = await load(page, url)
  if (group.title === route.name && loaded.title) group.title = loaded.title
  for (const problem of loaded.problems) group.problems.push({ width, problem })
  const notes = [loaded.note, loaded.loading ? 'still loading, so no screenshot' : null].filter(Boolean)
  surfaceEntry(group, 'page', 'page', loaded.title).shots[width] = {
    ...(loaded.loading ? {} : { file: await shoot(page, join(route.name, `page@${width}.png`), { full: true }) }),
    ...(notes.length ? { note: notes.join('; ') } : {}),
  }
  record(ctx, cover, await page.evaluate('__gallery.surfaces()'), width)

  // One trigger per surface id; a help popover is one surface per label. A page that did not load is not walked: its
  // surfaces would show the same trouble.
  const seen = new Set()
  const triggers = loaded.problems.length ? [] : (await page.evaluate(`__gallery.triggers(${includeHelp})`)).filter((t) => {
    const key = t.kind === 'help' ? `help:${t.label}` : t.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  let walked = 0
  for (const trigger of triggers) {
    const shell = trigger.shell
    if (shell && ctx.shellDone.get(width).has(trigger.id)) continue
    if (shell) ctx.shellDone.get(width).add(trigger.id)
    const target = shell ? ctx.shell : group
    const id = trigger.kind === 'help' ? `${trigger.id}-${hash(trigger.label)}` : trigger.id
    const entry = surfaceEntry(target, id, trigger.kind, trigger.label)
    const disabled = trigger.disabled && (await page.evaluate(`__gallery.enabled(${JSON.stringify(trigger)}, 5000)`))
    if (disabled) {
      entry.shots[width] = { note: `opener disabled: ${disabled}` }
      continue
    }
    const dir = shell ? 'shell' : route.name
    mkdirSync(join(out, dir), { recursive: true })
    const result = await openAndClose(page, trigger, join(dir, `${slug(id)}@${width}.png`))
    entry.shots[width] = result.shot
    if (result.surfaces) record(ctx, cover, result.surfaces, width)
    if (result.shot.problem) console.log(`       ${width} ${id}: ${result.shot.problem}`)
    if (result.reload) await load(page, url)
    walked++
  }
  for (const line of [...(loaded.note ? [loaded.note] : []), ...loaded.problems]) console.log(`       ${width} ${line}`)
  console.log(`${loaded.problems.length ? 'FAIL' : 'ok  '} ${String(width).padStart(4)} ${route.name}  ${walked} surface${walked === 1 ? '' : 's'}`)
}

function unreached(cover, reachedElsewhere = new Set()) {
  return [...cover].filter(([key, seen]) => !seen.reached && !reachedElsewhere.has(key)).map(([key, seen]) => ({ key, widths: [...seen.widths].sort((a, b) => b - a) }))
}

const tokens = (value) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean)

/** --projects keeps the Workspace pages and those Projects' pages; --routes then keeps routes, views or Projects. */
function pickRoutes(routes, filter, projects) {
  const keep = tokens(projects)
  if (keep.length) routes = routes.filter((r) => r.scope !== 'project' || keep.includes(r.project))
  const wanted = tokens(filter)
  if (!wanted.length) return routes
  // A token names a route, a view (every Project's page of that view) or a Project (every page of it).
  return routes.filter((r) => wanted.some((w) => r.name === w || r.name.split('--')[0] === w || r.name.endsWith(`--${w}`)))
}

async function main() {
  const given = arg('url')
  // Its own Studio runs this checkout with actions on, so dialogs show their real previews; the gallery clicks only
  // openers (data-surface), never a confirm button.
  const studio = given ? null : await startStudio({ workspace: resolve(arg('workspace') ?? join(import.meta.dirname, '..', '..')), port: Number(arg('port') ?? 8798), allowActions: true })
  const base = (given ?? studio.base).replace(/\/+$/, '')
  let browser
  try {
    const routes = pickRoutes(await studioRoutes(new URL(base).origin), arg('routes'), arg('projects'))
    if (!routes.length) throw new Error(`No route matches --routes ${arg('routes') ?? ''} --projects ${arg('projects') ?? ''}`)
    mkdirSync(out, { recursive: true })
    const ctx = {
      base,
      shell: { id: 'shell', title: '全局外壳', query: null, surfaces: [], unreached: [], problems: [] },
      groups: new Map(routes.map((r) => [r.name, { id: r.name, title: r.name, query: r.query, surfaces: [], unreached: [], problems: [] }])),
      cover: new Map(routes.map((r) => [r.name, new Map()])),
      shellCover: new Map(),
      shellDone: new Map(widths.map((w) => [w, new Set()])),
    }
    console.log(`gallery: ${routes.length} routes × ${widths.length} widths from ${base} (${lang}, ${theme}) → ${out}`)
    browser = await launchChrome({ chrome: arg('chrome') })
    const queue = [...widths]
    await Promise.all(Array.from({ length: Math.min(concurrency, widths.length) }, async () => {
      for (let width = queue.shift(); width !== undefined; width = queue.shift()) {
        let page = await preparePage(browser, width)
        try {
          for (const route of routes) {
            let timer
            try {
              const timeout = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`timed out after ${ROUTE_MS / 1000} s`)), ROUTE_MS) })
              await Promise.race([walkRoute(ctx, page, width, route), timeout])
            } catch (error) {
              ctx.groups.get(route.name).problems.push({ width, problem: `walk failed: ${error.message.split('\n')[0]}` })
              console.log(`FAIL ${String(width).padStart(4)} ${route.name}  ${error.message.split('\n')[0]}`)
              // An abandoned walk may still be driving this tab: carry on in a fresh one.
              page.close()
              page = await preparePage(browser, width)
            } finally {
              clearTimeout(timer)
            }
          }
        } finally {
          page.close()
        }
      }
    }))

    const shellReached = new Set([...ctx.shellCover].filter(([, seen]) => seen.reached).map(([key]) => key))
    ctx.shell.unreached = unreached(ctx.shellCover)
    for (const route of routes) ctx.groups.get(route.name).unreached = unreached(ctx.cover.get(route.name), shellReached)
    const manifest = { createdAt: new Date().toISOString(), target: base, lang, theme, widths, routes: [ctx.shell, ...ctx.groups.values()] }
    writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
    writeFileSync(join(out, 'index.html'), renderGallery(manifest))

    const totals = summarize(manifest)
    for (const route of manifest.routes) for (const u of route.unreached) console.log(`unreached ${route.id}: ${u.key} (${u.widths.join(', ')})`)
    for (const f of failureLines(manifest)) console.log(`failed ${f.route.id}${f.surface ? ` ${f.surface.id}` : ''} ${f.width}: ${f.problem}`)
    console.log(`\ngallery: ${totals.routes} routes, ${totals.surfaces} surfaces, ${totals.screenshots} screenshots, ${totals.unreached} unreached, ${totals.failures} failures`)
    console.log(`gallery: ${join(out, 'index.html')}`)
    process.exitCode = totals.unreached || totals.failures ? 1 : 0
  } finally {
    await browser?.close()
    studio?.stop()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
