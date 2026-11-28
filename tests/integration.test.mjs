import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { InsightsViewer } from '../src/web/server.mjs'
import { projectEvent, buildTimeline, timelineStats } from '../src/core/timeline.js'
import { extractFromTimeline, KnowledgeBase } from '../src/core/knowledge.js'

test('Web viewer 渲染知识库与时间线', async () => {
  const items = buildTimeline([
    { type: 'user', seq: 1, at: Date.now() - 10000, text: '决定用 TypeScript。' },
    { type: 'tool-call', seq: 2, at: Date.now(), name: 'bash' },
  ])
  const kb = new KnowledgeBase()
  kb.add(extractFromTimeline(items, { sessionId: 's1' }))
  const viewer = new InsightsViewer({ port: 0 })
  viewer.data = { knowledge: kb.toJSON(), timelines: { s1: items } }
  const html = viewer.render()
  assert.match(html, /跨会话知识库/)
  assert.match(html, /TypeScript/)
  assert.match(html, /s1/)
  assert.match(html, /tool-call/)
})

test('Web viewer HTTP 返回数据与首页', async () => {
  const viewer = new InsightsViewer({ port: 0 })
  viewer.data = { knowledge: [], timelines: {} }
  await viewer.start()
  const port = viewer.server.address().port
  const idx = await (await fetch(`http://127.0.0.1:${port}/`)).text()
  assert.match(idx, /DSH Insights/)
  const data = await (await fetch(`http://127.0.0.1:${port}/api/data`)).json()
  assert.deepEqual(data, { knowledge: [], timelines: {} })
  await viewer.stop()
})

test('端到端：事件→时间线→知识→序列化', () => {
  const events = [
    { type: 'user', seq: 1, at: 1000, text: '结论：用 SQLite 存知识库。' },
    { type: 'assistant', seq: 2, at: 2000, text: '决定采用 FTS5 做全文检索。' },
    { type: 'tool-result', seq: 3, at: 3000, tool: 'bash', result: 'Error: permission denied' },
  ]
  const tl = events.map(projectEvent)
  const stats = timelineStats(tl)
  const kb = new KnowledgeBase()
  kb.add(extractFromTimeline(tl, { sessionId: 's1' }))
  assert.equal(stats.total, 3)
  assert.ok(kb.stats().total >= 2)
  const json = JSON.stringify({ knowledge: kb.toJSON(), timelines: { s1: tl } })
  assert.ok(json.includes('SQLite'))
})
