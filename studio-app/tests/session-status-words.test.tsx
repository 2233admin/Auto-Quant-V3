import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setLanguage, uiValue } from '../src/i18n'

// Core Session status "active" means the Session is still open, not that work is running.
// The Tuning list showed two-day-idle Sessions as 进行中 ("in progress"); running stays 运行中.
test('an open Session reads as not finished, not as running', () => {
  setLanguage('zh')
  assert.equal(uiValue('active'), '未结束')
  assert.equal(uiValue('running'), '运行中')
  assert.notEqual(uiValue('active'), uiValue('In progress'))
  setLanguage('en')
})
