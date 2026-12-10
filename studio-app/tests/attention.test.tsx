import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { attentionItems } from '../src/ideas'
import { AttentionPage } from '../src/pages/Attention'
import { syntheticFactors, syntheticWorkspace } from './libraryFixture'

const STALE = { id: 'session-20261210T052859491691Z-70dc1c27039a', studyId: 'ohlcv-rl-factor-policy', reason: 'Installed Harness differs from the Session baseline' }

// A stale Session is a Session state: its Project stays valid, and Attention lists the Session once, linked to Tuning.
test('a valid Project with a stale Session gives Attention one Session item', () => {
  const [desk, other] = syntheticFactors(2)
  const workspace = syntheticWorkspace([{ ...desk, valid: true, staleSessions: [STALE] }, other])
  const items = attentionItems(workspace)
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'session')
  const html = renderToStaticMarkup(<AttentionPage workspace={workspace} />)
  assert.equal([...html.matchAll(/<li [^>]*class="att-item"/g)].length, 1)
  assert.match(html, /<li class="att-item" data-kind="session">/)
  assert.match(html, new RegExp(`href="/\\?view=tuning&amp;id=${desk.id}" translate="no">`))
  assert.match(html, new RegExp(`translate="no"> ${STALE.id}</span>`))
  assert.match(html, /<p class="small">Session stale: needs a new Session\.<\/p><p class="muted small">Installed Harness differs from the Session baseline<\/p>/)
  assert.doesNotMatch(html, /does not verify/)
  setLanguage('zh')
  try {
    assert.match(renderToStaticMarkup(<AttentionPage workspace={workspace} />), /会话已过期：需要新会话。[\s\S]*已安装的 Harness 与会话基线不一致/)
  } finally { setLanguage('en') }
})

test('an invalid Project still reads as a Project item beside its stale Session', () => {
  const [desk] = syntheticFactors(1)
  const items = attentionItems(syntheticWorkspace([{ ...desk, valid: false, diagnostics: 1, staleSessions: [STALE] }]))
  assert.deepEqual(items.map((item) => item.kind), ['project', 'session'])
  assert.deepEqual(attentionItems(syntheticWorkspace([desk])), [])
})
