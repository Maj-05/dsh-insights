import { runInNewContext } from 'node:vm'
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

test('查看来源只标记窗口内命中的一行，兼容重复和缺失的序号', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'insights-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const dataFile = path.join(dir, 'snapshot.json')
  const items = buildTimeline([1, 2, 3, 4, 5, 5, null].map((seq, at) => ({
    seq, at, type: 'user', text: 'event-' + at,
  })))
  const knowledge = [6, 4].map(i => ({ sessionId: 's', seq: items[i].seq, text: items[i].detail }))
  await fs.writeFile(dataFile, JSON.stringify({ knowledge, timelines: { s: items } }))
  const viewer = new InsightsViewer({ port: 0, dataFile })
  await viewer.start()
  t.after(() => viewer.stop())
  const html = await (await fetch('http://127.0.0.1:' + viewer.server.address().port)).text()
  const nodes = { sess: {}, tl: {}, traceBar: { style: {} }, traceMsg: {} }
  const document = { getElementById: id => nodes[id], querySelectorAll: () => [] }
  const { trace, clearTrace } = runInNewContext(html.match(/<script>([^]*?)<\/script>/)[1] +
    '\n;({ trace, clearTrace })', { document })
  for (const [i, entry] of knowledge.entries()) {
    trace(i)
    const hits = nodes.tl.innerHTML.split('<div class="row ').filter(row => row.startsWith('hit"'))
    assert.equal(hits.length, 1)
    assert.ok(hits[0].includes(entry.text))
    clearTrace()
    assert.doesNotMatch(nodes.tl.innerHTML, /row hit/)
  }
})

test('HTTP 刷新快照，保留特殊文本和最后一次有效数据', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'insights 文件 '))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const dataFile = path.join(dir, 'snapshot.json')
  const viewer = new InsightsViewer({ port: 0, dataFile })
  await viewer.start()
  t.after(() => viewer.stop())
  const base = 'http://127.0.0.1:' + viewer.server.address().port
  const read = async () => (await fetch(base + '/api/data')).json()
  const text = '前</ScRiPt> & " \\ <测试> 后'
  const data = { knowledge: [{ text }], timelines: { s: [{ detail: text }] } }
  await fs.writeFile(dataFile, JSON.stringify(data))
  const html = await (await fetch(base + '/index.html')).text()
  const script = html.match(/<script>([^]*?)<\/script>/i)[1]
  const nodes = { sess: { value: 's' }, tl: {} }
  const document = { getElementById: id => nodes[id] }
  assert.equal(runInNewContext(script + '\nDATA.knowledge[0].text', { document }), text)
  assert.match(nodes.tl.innerHTML, /&lt;\/ScRiPt&gt;/)
  for (const invalid of ['{', '{}', '{"knowledge":[{"text":{}}],"timelines":{}}', '{"knowledge":[null],"timelines":{}}',
    '{"knowledge":[],"timelines":[]}', '{"knowledge":[],"timelines":{"s":[null]}}']) {
    await fs.writeFile(dataFile, invalid)
    assert.deepEqual(await read(), data)
  }
  const empty = { knowledge: [], timelines: {} }
  await fs.writeFile(dataFile, JSON.stringify(empty))
  assert.deepEqual(await read(), empty)
})
