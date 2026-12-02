// Layout-shift audit for AutoQuant Studio: every page on Chrome's "Slow 4G" preset with the cache disabled, at desktop
// width only (Studio has no phone layout; tests/desktop-only.test.tsx keeps VIEWPORTS desktop). Writes report.json and
// one video per page. Needs a running `aq studio serve` and Playwright.
// usage: node scripts/cls-audit.cjs <outDir> [video=1] [pages=comma list]
//   AQ_STUDIO_URL (default http://127.0.0.1:8770), AQ_PLAYWRIGHT (module path, default 'playwright'), AQ_CHROME (executable)
const { chromium } = require(process.env.AQ_PLAYWRIGHT || 'playwright')
const fs = require('fs')
const path = require('path')

const OUT = process.argv[2]
const VIDEO = process.argv[3] !== '0'
const ONLY = process.argv[4] ? process.argv[4].split(',') : null
const BASE = process.env.AQ_STUDIO_URL || 'http://127.0.0.1:8770'
const EXE = process.env.AQ_CHROME || undefined
const DESKTOP_MIN_WIDTH = 1280
const PAGES = [
  ['projects', '/?view=projects'],
  ['factors', '/?view=factors'],
  ['factor', '/?view=factor&id=lorentzian-knn-btc-1h'],
  ['project', '/?view=project&id=sample-research-desk'],
  ['runs', '/?view=runs'],
  ['strategies', '/?view=strategies'],
  ['tuning', '/?view=tuning'],
  ['research', '/?view=research'],
  ['attention', '/?view=attention'],
  ['settings', '/?view=settings'],
  ['assistant', '/?view=assistant'],
]
const VIEWPORTS = [['desktop', 1440, 900]]
for (const [name, w] of VIEWPORTS) {
  if (w < DESKTOP_MIN_WIDTH) throw new Error(`viewport ${name} is ${w}px wide; Studio is desktop-only, audit at ${DESKTOP_MIN_WIDTH}px or wider`)
}

// Records every layout-shift entry (including ones without recent input) with the shifted nodes.
const OBSERVER = `(() => {
  window.__ls = [];
  const name = (n) => { if (!n || n.nodeType !== 1) return n && n.nodeName || '?';
    const cls = (n.className && n.className.baseVal === undefined ? n.className : '').toString().trim().split(/\\s+/).slice(0, 3).join('.');
    const t = (n.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
    return n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (cls ? '.' + cls : '') + (t ? ' "' + t + '"' : ''); };
  new PerformanceObserver((list) => { for (const e of list.getEntries()) {
    window.__ls.push({ t: Math.round(e.startTime), value: +e.value.toFixed(4), input: e.hadRecentInput,
      sources: (e.sources || []).map((s) => ({ node: name(s.node), from: [s.previousRect.x, s.previousRect.y, s.previousRect.width, s.previousRect.height].map(Math.round), to: [s.currentRect.x, s.currentRect.y, s.currentRect.width, s.currentRect.height].map(Math.round) })) });
  } }).observe({ type: 'layout-shift', buffered: true });
})()`

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const report = []
  for (const [vp, w, h] of VIEWPORTS) {
    for (const [name, url] of PAGES) {
      if (ONLY && !ONLY.includes(name)) continue
      for (let attempt = 0; attempt < 2; attempt++) {
      const browser = await chromium.launch({ executablePath: EXE })
      try {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...(VIDEO ? { recordVideo: { dir: path.join(OUT, 'raw'), size: { width: w, height: h } } } : {}) })
      await ctx.addInitScript({ content: OBSERVER })
      const page = await ctx.newPage()
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
      // Chrome DevTools "Slow 4G" preset: 150 ms RTT, 1.6 Mbps down, 750 kbps up.
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 })
      const t0 = Date.now()
      await page.goto(BASE + url, { waitUntil: 'load', timeout: 180000 })
      try { await page.waitForFunction(() => document.body.innerText.includes('更新于') && !document.body.innerText.includes('加载中'), null, { timeout: 120000 }) } catch {}
      await page.waitForTimeout(3000)
      const shifts = await page.evaluate(() => window.__ls)
      const cls = shifts.filter((s) => !s.input).reduce((a, s) => a + s.value, 0)
      report.push({ page: name, viewport: vp, ms: Date.now() - t0, cls: +cls.toFixed(4), shifts })
      const video = page.video()
      await ctx.close()
      if (video) fs.renameSync(await video.path(), path.join(OUT, `${name}-${vp}.webm`))
      console.log(`${vp} ${name} CLS=${cls.toFixed(4)} shifts=${shifts.length} ${Date.now() - t0}ms`)
      await browser.close(); break
      } catch (e) { console.log(`${vp} ${name} attempt ${attempt} failed: ${String(e).slice(0, 80)}`); await browser.close().catch(() => {}) }
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1))
}
run().catch((e) => { console.error(e); process.exit(1) })
