// node studio-app/scripts/smoke-controls.mjs [--chrome <path>] (or set CHROME_PATH)
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchChrome, openPage, waitFor } from './cdp.mjs'

async function click(page, role, name) {
  const { nodes } = await page.send('Accessibility.getFullAXTree')
  const matches = nodes.filter(node => !node.ignored && node.role?.value === role && node.name?.value === name)
  assert.equal(matches.length, 1, `Expected one accessible ${role} named "${name}", found ${matches.length}`)
  const { model: { border } } = await page.send('DOM.getBoxModel', { backendNodeId: matches[0].backendDOMNodeId })
  // Dispatch through Chromium's hit testing, not element.click(): a clipped or inert portal must fail.
  const point = { x: (border[0] + border[4]) / 2, y: (border[1] + border[5]) / 2 }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
}

async function press(page, key) {
  const codes = { Tab: 9, Enter: 13, Escape: 27, End: 35, Home: 36, ArrowUp: 38, ArrowDown: 40 }
  const params = { key, code: key === ' ' ? 'Space' : key.length === 1 ? `Key${key.toUpperCase()}` : key,
    windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0) }
  for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, ...params })
}

async function expectChoice(page, formId, value, changes, expanded = false) {
  const state = await page.evaluate(`(() => {
    const form = document.getElementById(${JSON.stringify(formId)})
    const combo = form.querySelector('[role=combobox]')
    return { values: new FormData(form).getAll('choice'), changes: JSON.parse(form.querySelector('[data-changes]').value),
      submits: Number(form.querySelector('[data-submits]').value), expanded: combo.getAttribute('aria-expanded'),
      listboxes: [...document.querySelectorAll('[role=listbox]')].filter(list => list.checkVisibility()).length }
  })()`)
  assert.deepEqual(state, { values: [value], changes, submits: 0, expanded: String(expanded), listboxes: expanded ? 1 : 0 }, `${formId} selection`)
}

async function expectName(page, selector, label) {
  const { root } = await page.send('DOM.getDocument')
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector })
  assert.ok(nodeId, `Missing ${selector}`)
  const { nodes } = await page.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })
  assert.equal(nodes[0]?.name?.value, label, `Accessible name of ${selector}`)
}

async function expectActive(page, label) {
  // Read the option announced to assistive technology, not the component's private cursor.
  const active = await page.evaluate(`(() => {
    const trigger = document.activeElement
    const list = document.getElementById(trigger.getAttribute('aria-controls'))
    const option = document.getElementById(trigger.getAttribute('aria-activedescendant'))
    return list?.getAttribute('role') === 'listbox' && list.contains(option) && option?.getAttribute('role') === 'option' ? '#' + CSS.escape(option.id) : null
  })()`)
  assert.ok(active, 'Focused combobox must identify an active option in its listbox')
  await expectName(page, active, label)
}

async function checkChoices(page) {
  const combo = () => click(page, 'combobox', 'Desk choice')
  await click(page, 'combobox', 'Locked choice')
  await expectChoice(page, 'desk', 'a', [])
  await click(page, 'button', 'Leave list')
  await press(page, 'Tab')
  await press(page, 'Enter')
  await expectActive(page, 'Alpha')
  for (const [key, label] of [['ArrowDown', 'Copper'], ['ArrowUp', 'Alpha'], ['End', 'Zinc'], ['Home', 'Alpha'], ['z', 'Zinc']]) {
    await press(page, key)
    await expectActive(page, label)
  }
  await expectChoice(page, 'desk', 'a', [], true)
  await press(page, 'Escape')
  await expectChoice(page, 'desk', 'a', [])
  await press(page, 'Enter')
  await press(page, 'End')
  await press(page, 'Enter')
  await expectChoice(page, 'desk', 'z', ['z'])

  await combo()
  await click(page, 'option', 'Zinc')
  await expectChoice(page, 'desk', 'z', ['z']) // selecting the current item is not a change
  await combo()
  await click(page, 'option', 'Beta')
  await expectChoice(page, 'desk', 'z', ['z'], true)
  await click(page, 'option', 'Copper')
  await expectChoice(page, 'desk', 'c', ['z', 'c']) // pointer hit beyond the clipped row
  await combo()
  await click(page, 'button', 'Leave list')
  await expectChoice(page, 'desk', 'c', ['z', 'c'])
}

async function checkDatesAndForm(page) {
  const validity = (name, value) => page.evaluate(`(() => {
    const field = document.forms.desk.elements.namedItem(${JSON.stringify(name)})
    const previous = field.value
    field.value = ${JSON.stringify(value)}
    const { valueMissing, rangeUnderflow, rangeOverflow, stepMismatch, valid } = field.validity
    field.value = previous
    return { valueMissing, rangeUnderflow, rangeOverflow, stepMismatch, valid }
  })()`)
  for (const [field, value, flag] of [
    ['day', '', 'valueMissing'], ['day', '2026-02-28', 'rangeUnderflow'], ['day', '2026-04-01', 'rangeOverflow'],
    ['cutoff', '2026-03-15T08:45', 'rangeUnderflow'], ['cutoff', '2026-03-15T16:15', 'rangeOverflow'],
    ['cutoff', '2026-03-15T10:05', 'stepMismatch'], ['cutoff', '2026-03-15T10:15', 'valid'],
  ]) assert.ok((await validity(field, value))[flag], `${field}=${value}: expected ${flag}`)

  for (const [name, label] of [['day', 'Trading day'], ['cutoff', 'Cutoff'], ['start', 'Start'], ['end', 'End']]) {
    await expectName(page, `#desk input[name="${name}"]`, label)
  }
  assert.ok(await page.evaluate('document.forms.desk.elements.start.readOnly'), 'The start of the range is read-only')
  for (const label of ['Trading day', 'Cutoff', 'Start', 'End']) await click(page, 'button', `Open calendar: ${label}`)
  assert.deepEqual(await page.evaluate('controlProbe.pickerCalls'), ['day', 'cutoff'], 'Only editable fields may invoke showPicker')
  await expectChoice(page, 'desk', 'c', ['z', 'c']) // no icon submitted the form
  assert.deepEqual(await page.evaluate('[...new FormData(document.forms.desk)].sort()'), [
    ['choice', 'c'], ['cutoff', '2026-03-15T12:30'], ['day', '2026-03-15'], ['start', '2026-03-01'],
  ], 'Named values retain their native formats; disabled fields are omitted')
  await click(page, 'button', 'Apply')
  assert.equal(await page.evaluate(`document.querySelector('#desk [data-submits]').value`), '1', 'Explicit submit must still work')
}

async function checkModal(page) {
  await click(page, 'button', 'Open dialog')
  await click(page, 'combobox', 'Dialog choice')
  await press(page, 'End')
  await expectActive(page, 'Zinc')
  await press(page, 'Escape')
  assert.ok(await page.evaluate(`!!document.querySelector('dialog:modal')`), 'Escape should cancel the list, not dismiss the dialog')
  await expectChoice(page, 'modal', 'a', [])
  await click(page, 'combobox', 'Dialog choice')
  await click(page, 'option', 'Zinc')
  await expectChoice(page, 'modal', 'z', ['z'])
}

/** Navigate a disposable cdp.mjs page to the probe; caller retains ownership of the browser and socket. */
export async function runControlProbe(page) {
  const require = createRequire(import.meta.url)
  const { buildSync } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const { outputFiles } = buildSync({ entryPoints: [join(import.meta.dirname, '../tests/fixtures/control-probe.tsx')],
    outfile: 'probe.js', bundle: true, write: false, globalName: 'controlProbe', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' } })
  await page.send('Page.navigate', { url: 'data:text/html,<!doctype html><title>Studio control probe</title><body></body>' })
  await waitFor(() => page.evaluate(`document.title === 'Studio control probe' && !!document.body`), 'isolated probe page', 5000)
  const errors = []
  const stop = page.on(({ method, params }) => {
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
  })
  try {
    const css = outputFiles.find(file => file.path.endsWith('.css')).text
    await page.evaluate(`document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)}; void 0`)
    await page.evaluate(outputFiles.find(file => file.path.endsWith('.js')).text)
    await checkChoices(page)
    await click(page, 'checkbox', 'Include evidence')
    assert.equal(await page.evaluate(`new FormData(document.forms.desk).get('include')`), 'on')
    await press(page, ' ')
    assert.deepEqual(await page.evaluate(`[document.activeElement.getAttribute('aria-checked'), new FormData(document.forms.desk).has('include')]`), ['false', false])
    await checkDatesAndForm(page)
    await checkModal(page)
    assert.deepEqual(errors, [], 'Uncaught exceptions in control interactions')
    console.log('ok   Studio controls: keyboard, pointer, modal, form and date picker behavior')
  } finally {
    stop()
  }
}

async function main() {
  const profile = await mkdtemp(join(tmpdir(), 'aq-controls-'))
  let chrome, page
  try {
    const flag = process.argv.indexOf('--chrome')
    chrome = launchChrome(profile, flag < 0 ? undefined : process.argv[flag + 1])
    await once(chrome, 'spawn')
    page = await openPage(profile)
    await runControlProbe(page)
  } finally {
    page?.ws.close()
    if (chrome && chrome.exitCode === null && chrome.kill()) await once(chrome, 'close')
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1 })
}
