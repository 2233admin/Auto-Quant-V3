import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProjectSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { projectHeadline } from '../src/pages/project/ProjectResearch'

const project = {
  valid: false,
  studies: [{}],
  runs: [{}, {}],
  agentWorkBrief: {
    review: {
      status: 'blocked',
      label: 'CURRENT EVIDENCE STALE',
      detail: 'The active Session no longer matches fixed Project authority and is not writable.',
      boundary: 'fixed Study authority · no trading authority',
    },
  },
  sessions: [{ id: 's1', status: 'active', experiments: [{ sequence: 1, hypothesis: 'Baseline: hold', verdict: 'REVERT' }] }],
} as unknown as ProjectSnapshot

test('the Project headline translates each server sentence before joining them', () => {
  setLanguage('zh')
  const zh = projectHeadline(project)
  assert.equal(zh.text, '当前会话已与项目锁定的依据不一致，不能再写入; Baseline 未成立 (REVERT)')
  assert.deepEqual(zh.why, ['当前证据已过期', '依据为锁定的研究 · 无交易权限'])
  setLanguage('en')
  const en = projectHeadline(project)
  assert.equal(en.text, 'The active Session no longer matches fixed Project authority and is not writable; Baseline did not hold (REVERT)')
})
