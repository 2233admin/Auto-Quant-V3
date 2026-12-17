// The surface gallery's page: turns the manifest the gallery run writes into one self-contained index.html that sits
// beside the screenshots and links them by relative path. Pure: no file system, no browser.
//
// Manifest:
//   { createdAt, target, lang, theme, widths: number[], routes: Route[] }
//   Route   = { id, title, query: string | null (null for the shell group), surfaces: Surface[],
//               unreached: { key: string, widths: number[] }[], problems: { width: number, problem: string }[] }
//   Surface = { id, label, kind: 'page' | 'surface' | 'help', shots: { [width]: Shot } }
//   Shot    = { file?: string (relative to index.html), problem?: string, note?: string }

/** Counts shown at the top of the page and printed by the gallery run. */
export function summarize(manifest) {
  let surfaces = 0
  let screenshots = 0
  let unreached = 0
  let failures = 0
  let routes = 0
  for (const route of manifest.routes) {
    if (route.query !== null) routes++
    unreached += route.unreached.length
    failures += route.problems.length
    for (const surface of route.surfaces) {
      if (surface.kind !== 'page') surfaces++
      for (const shot of Object.values(surface.shots)) {
        if (shot.file) screenshots++
        if (shot.problem) failures++
      }
    }
  }
  return { routes, surfaces, screenshots, unreached, failures }
}

/** Every failed open or close and every page that did not load, one line each. */
export function failureLines(manifest) {
  const lines = []
  for (const route of manifest.routes) {
    for (const { width, problem } of route.problems) lines.push({ route, surface: null, width, problem })
    for (const surface of route.surfaces) {
      for (const [width, shot] of Object.entries(surface.shots)) if (shot.problem) lines.push({ route, surface, width: Number(width), problem: shot.problem })
    }
  }
  return lines
}

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const anchor = (prefix, ...parts) => `${prefix}-${parts.join('--')}`.replace(/[^A-Za-z0-9_-]+/g, '-')
// Thumbnails keep the widths' proportions, so a row reads as the same surface narrowing.
const SCALE = 0.2

function shotCell(width, shot, label) {
  const style = `width:${Math.round(width * SCALE)}px`
  if (!shot) return `<figure class="shot is-missing" style="${style}"><div class="blank">未显示</div><figcaption>${width}</figcaption></figure>`
  const image = shot.file
    ? `<a class="thumb" href="${escape(shot.file)}"><img src="${escape(shot.file)}" alt="${escape(`${label} at ${width} px`)}" loading="lazy"></a>`
    : '<div class="blank">无截图</div>'
  const problem = shot.problem ? `<p class="problem">${escape(shot.problem)}</p>` : ''
  const note = shot.note ? `<p class="note">${escape(shot.note)}</p>` : ''
  return `<figure class="shot${shot.problem ? ' is-failed' : ''}" style="${style}">${image}<figcaption>${width}</figcaption>${problem}${note}</figure>`
}

function surfaceBlock(route, surface, widths) {
  const label = surface.kind === 'page' ? route.title : surface.label
  const tag = surface.kind === 'help' ? ' <span class="tag">帮助</span>' : ''
  const head = surface.kind === 'page'
    ? '<h3>page</h3>'
    : `<h3><code>${escape(surface.id)}</code>${tag} <span class="label">${escape(surface.label)}</span></h3>`
  return `<div class="surface" id="${anchor('s', route.id, surface.id)}">${head}<div class="shots">${widths.map((w) => shotCell(w, surface.shots[w], label)).join('')}</div></div>`
}

function unreachedList(route) {
  if (!route.unreached.length) return ''
  return `<div class="unreached"><h3>未打开的界面</h3><ul>${route.unreached.map((u) => `<li><code>${escape(u.key)}</code> <span class="widths">${u.widths.join(', ')}</span></li>`).join('')}</ul></div>`
}

// Several routes share a page title (every Project's Tuning page), so the route id follows it.
const routeLink = (route) => `<a href="#${anchor('r', route.id)}">${escape(route.title)}</a>${route.query === null ? '' : ` <small class="rid">${escape(route.id)}</small>`}`

export function renderGallery(manifest) {
  const totals = summarize(manifest)
  const failures = failureLines(manifest)
  const index = manifest.routes.map((route) => `<li>${routeLink(route)}${route.unreached.length ? ` <span class="badge">${route.unreached.length}</span>` : ''}<ol>${route.surfaces.filter((s) => s.kind !== 'page').map((s) => `<li><a href="#${anchor('s', route.id, s.id)}">${escape(s.id)}</a></li>`).join('')}</ol></li>`).join('')
  const unreached = manifest.routes.flatMap((route) => route.unreached.map((u) => `<li>${routeLink(route)} <code>${escape(u.key)}</code> <span class="widths">${u.widths.join(', ')}</span></li>`))
  const failed = failures.map((f) => `<li>${routeLink(f.route)} ${f.surface ? `<code>${escape(f.surface.id)}</code> ` : ''}${f.width}: ${escape(f.problem)}</li>`)
  const sections = manifest.routes.map((route) => `<section class="route" id="${anchor('r', route.id)}"><h2>${escape(route.title)}${route.query ? ` <code>${escape(route.query)}</code>` : ''}</h2>${route.problems.map((p) => `<p class="problem">${p.width}: ${escape(p.problem)}</p>`).join('')}${route.surfaces.map((s) => surfaceBlock(route, s, manifest.widths)).join('')}${unreachedList(route)}</section>`).join('')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Studio 界面图集</title>
<style>
:root { color-scheme: dark; --bg: #111316; --panel: #181b1f; --line: #2a2f36; --text: #e6e8eb; --muted: #9aa3ad; --bad: #f2777a; --warn: #e5c07b; }
* { box-sizing: border-box; }
body { margin: 0; display: grid; grid-template-columns: 260px 1fr; min-height: 100vh; background: var(--bg); color: var(--text); font: 13px/1.5 system-ui, sans-serif; }
nav { position: sticky; top: 0; height: 100vh; overflow: auto; padding: 16px; border-right: 1px solid var(--line); background: var(--panel); }
nav h1 { margin: 0 0 12px; font-size: 15px; }
nav ol { margin: 0; padding-left: 16px; }
nav > ol { padding: 0; list-style: none; }
nav > ol > li { margin-bottom: 6px; }
a { color: #8ab4f8; text-decoration: none; }
a:hover { text-decoration: underline; }
main { padding: 16px 24px 64px; min-width: 0; }
.summary dl { display: flex; flex-wrap: wrap; gap: 8px 24px; margin: 0 0 8px; }
.summary dt { color: var(--muted); }
.summary dd { margin: 0; font-size: 20px; font-variant-numeric: tabular-nums; }
.summary .meta { color: var(--muted); margin: 0 0 12px; }
.summary .bad dd { color: var(--bad); }
.route { margin-top: 32px; border-top: 1px solid var(--line); }
.route h2 { font-size: 16px; margin: 16px 0 8px; }
.surface { margin: 12px 0 20px; }
.surface h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; }
.label { color: var(--muted); font-weight: 400; }
.tag, .badge { padding: 0 6px; border: 1px solid var(--line); border-radius: 8px; color: var(--muted); font-size: 11px; font-weight: 400; }
.badge { border-color: var(--bad); color: var(--bad); }
.shots { display: flex; gap: 12px; align-items: flex-start; overflow-x: auto; padding-bottom: 4px; }
.shot { margin: 0; flex: none; }
.shot img { display: block; width: 100%; height: auto; border: 1px solid var(--line); background: #000; }
.shot .blank { display: grid; place-items: center; height: 180px; border: 1px dashed var(--line); color: var(--muted); font-size: 11px; text-align: center; }
.shot.is-failed img, .shot.is-failed .blank { border-color: var(--bad); }
figcaption { color: var(--muted); font-size: 11px; }
.problem { margin: 2px 0; color: var(--bad); font-size: 11px; }
.note { margin: 2px 0; color: var(--warn); font-size: 11px; }
.unreached h3, .lists h2 { font-size: 13px; color: var(--bad); }
.widths, .rid { color: var(--muted); font-size: 11px; }
code { font: 12px ui-monospace, monospace; }
#lightbox { position: fixed; inset: 0; display: grid; place-items: center; padding: 24px; background: rgb(0 0 0 / 0.85); cursor: zoom-out; }
#lightbox[hidden] { display: none; }
#lightbox img { max-width: 100%; max-height: 100%; }
</style>
</head>
<body>
<nav aria-label="路由"><h1>界面图集</h1><ol>${index}</ol></nav>
<main>
<section class="summary">
<dl>
<div><dt>路由</dt><dd>${totals.routes}</dd></div>
<div><dt>次级界面</dt><dd>${totals.surfaces}</dd></div>
<div><dt>截图</dt><dd>${totals.screenshots}</dd></div>
<div class="${totals.unreached ? 'bad' : ''}"><dt>未打开的界面</dt><dd>${totals.unreached}</dd></div>
<div class="${totals.failures ? 'bad' : ''}"><dt>失败</dt><dd>${totals.failures}</dd></div>
</dl>
<p class="meta">${escape(manifest.target)} · ${escape(manifest.lang)} · ${escape(manifest.theme)} · 宽度 ${manifest.widths.join(', ')} · ${escape(manifest.createdAt)}</p>
<div class="lists">
${unreached.length ? `<h2>未打开的界面</h2><ul class="all-unreached">${unreached.join('')}</ul>` : ''}
${failed.length ? `<h2>失败</h2><ul class="all-failures">${failed.join('')}</ul>` : ''}
</div>
</section>
${sections}
</main>
<div id="lightbox" hidden><img alt=""></div>
<script>
const box = document.getElementById('lightbox')
document.addEventListener('click', (event) => {
  const link = event.target.closest('a.thumb')
  if (link) { event.preventDefault(); box.querySelector('img').src = link.getAttribute('href'); box.hidden = false }
  else if (event.target.closest('#lightbox')) box.hidden = true
})
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') box.hidden = true })
</script>
</body>
</html>
`
}
