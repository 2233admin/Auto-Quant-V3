import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACTION_TIMEOUT_MS, REQUEST_TIMEOUT_MS, timeoutFor } from '../src/actions/client'

test('action POSTs wait longer than reads, because they re-verify market data', () => {
  assert.equal(timeoutFor('GET'), REQUEST_TIMEOUT_MS)
  assert.equal(timeoutFor('POST'), ACTION_TIMEOUT_MS)
  assert.ok(ACTION_TIMEOUT_MS >= 60_000)
})
