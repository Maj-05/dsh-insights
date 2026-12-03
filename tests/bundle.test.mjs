import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../bundle/index.js'

test('the shipped host entry resolves its core modules', () => {
  assert.equal(typeof apply, 'function')
})
