import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { NextMoveAction, nextMoveTarget } from '../src/pages/project/NextMoveAction'

const project = {
  id: 'knn',
  factorExplorer: { run: { id: 'r1', studyId: 'ohlcv-factor-quality' } },
  sessions: [{
    session: { id: 's-stale', status: 'active', studyId: 'ohlcv-factor-quality' },
    authority: { valid: false, issues: [{ code: 'session.harness-stale', message: 'Installed Harness differs from the Session baseline' }] },
  }],
} as unknown as ProjectSnapshot

const show = { id: 'session.show', argv: ['aq', 'session', 'show', 'D:/p/knn', '--session', 's-stale'], display: "aq session show 'D:/p/knn' --session s-stale" }

test('each recommended command maps to the Studio surface that already does it', () => {
  setLanguage('en')
  assert.deepEqual(nextMoveTarget(project, show), {
    kind: 'link', href: '#session-s-stale', label: 'Show this Session', reasons: ['Installed Harness differs from the Session baseline'],
  })
  assert.deepEqual(nextMoveTarget(project, { id: 'session.start', argv: ['aq', 'session', 'start', 'D:/p/knn', '--study', 'ohlcv-factor-quality'] }),
    { kind: 'start-session', studyId: 'ohlcv-factor-quality', label: 'Start research Session' })
  assert.equal(nextMoveTarget(project, { id: 'run.show', argv: ['aq', 'run', 'show', 'D:/p/knn', '--run', 'r 1'] })?.kind, 'link')
  assert.match((nextMoveTarget(project, { id: 'experiment.evaluate' }) as { href: string }).href, /view=factor.*idea=1/)
  assert.equal(nextMoveTarget(project, { id: 'report.publish', argv: ['aq', 'report', 'publish'] }), null)
})

test('the move renders as a button with the reason, and keeps the exact command folded', () => {
  setLanguage('zh')
  const html = renderToStaticMarkup(<NextMoveAction project={project} action={show} />)
  assert.match(html, /<a class="abtn abtn--primary" href="#session-s-stale">查看这个会话<\/a>/)
  assert.match(html, /已安装的 Harness 与会话基线不一致/)
  assert.match(html, /<details class="pj-next-cmd"><summary[^>]*>命令行<\/summary>/)
  const unmapped = renderToStaticMarkup(<NextMoveAction project={project} action={{ id: 'report.publish', display: 'aq report publish' }} />)
  assert.doesNotMatch(unmapped, /<details/)
  assert.match(unmapped, /aq report publish/)
  setLanguage('en')
})
