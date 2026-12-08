import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionsProvider } from '../src/actions/ActionsContext'
import type { WorkspaceSummary } from '../src/api'
import { useHandoff } from '../src/pages/assistant/openaliceLink'

function Probe() {
  return <span>{useHandoff().available ? 'offered' : 'withheld'}</span>
}

const render = (workspace: unknown) =>
  renderToStaticMarkup(<ActionsProvider workspace={workspace as WorkspaceSummary} routeKey="k" go={() => {}} refresh={() => {}}><Probe /></ActionsProvider>)

test('a Studio launched by a host offers no hand-off to that host', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' }, addEventListener() {}, removeEventListener() {} } })
  try {
    assert.match(render({ projects: [] }), /offered/)
    assert.match(render({ projects: [], host: { name: 'openalice' } }), /withheld/)
    assert.match(renderToStaticMarkup(<Probe />), /offered/, 'a page rendered on its own is standalone')
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window
  }
})
