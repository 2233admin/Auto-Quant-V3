import assert from 'node:assert/strict'

/** SSR only has the closed trigger. Menu contents and selection events belong in the browser fixture. */
export function comboboxes(html: string) {
  return [...html.matchAll(/(<button\b[^>]*\brole="combobox"[^>]*>)([\s\S]*?)<\/button>/g)].map(([, tag, body]) => ({
    tag, text: body.replace(/<[^>]*>/g, '').trim(),
    attr: (name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1],
  }))
}

export function combobox(html: string, label?: string) {
  const boxes = comboboxes(html).filter(box => label === undefined || box.attr('aria-label') === label)
  assert.equal(boxes.length, 1, `expected one ${label ? `combobox named ${label}` : 'combobox'} in the supplied markup`)
  assert.equal(boxes[0].attr('aria-expanded'), 'false')
  return boxes[0]
}

/** Find a labelled input without depending on the wrapper or React's attribute order. */
export function inputAttrs(html: string, label: string) {
  const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => Object.fromEntries(
    [...tag.matchAll(/ ([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]),
  )).filter(input => input['aria-label'] === label)
  assert.equal(inputs.length, 1, label)
  return inputs[0]
}
