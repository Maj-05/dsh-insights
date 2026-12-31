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
  const nodes = { kind: {}, query: {}, count: {}, sess: {}, tl: {}, traceBar: { style: {} }, traceMsg: {} }
  const document = { getElementById: id => nodes[id], querySelectorAll: () => [], querySelector: () => null }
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
  const nodes = { kind: {}, query: {}, count: {}, sess: { value: 's' }, tl: {} }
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

test('查看器仅提供页面和数据的 GET/HEAD，快照暂时缺失时保留数据', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const dataFile = path.join(dir, 'fixture.json')
  const data = { knowledge: [], timelines: { s: [{ detail: 'synthetic' }] } }
  await fs.writeFile(dataFile, JSON.stringify(data))
  const viewer = new InsightsViewer({ port: 0, dataFile, dir })
  await viewer.start()
  t.after(() => viewer.stop())
  const base = 'http://127.0.0.1:' + viewer.server.address().port
  for (const route of ['/fixture.json', '/server.mjs', '//invalid', '/api/data/']) {
    const response = await fetch(base + route)
    assert.equal(response.status, 404)
    assert.equal(await response.text(), '')
  }
  await fs.unlink(dataFile)
  for (const route of ['/', '/index.html', '/api/data']) {
    const url = base + route + '?refresh=1'
    const post = await fetch(url, { method: 'POST' })
    assert.equal(post.status, 405)
    assert.equal(post.headers.get('allow'), 'GET, HEAD')
    assert.equal(await post.text(), '')
    const head = await fetch(url, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')
    const get = await fetch(url)
    assert.equal(get.status, 200)
    assert.equal(get.headers.get('content-type'), head.headers.get('content-type'))
    assert.equal(get.headers.get('cache-control'), 'no-store')
    if (route === '/api/data') assert.deepEqual(await get.json(), data)
    else assert.match(await get.text(), /synthetic/)
  }
})

test('时间线组合筛选保持原序，错误只匹配回合错误和工具错误', () => {
  const viewer = new InsightsViewer()
  const items = buildTimeline([
    { seq: 1, type: 'user', text: 'error' },
    { seq: 2, type: 'tool-result', text: 'no error at startup, ERROR: disk' },
    { seq: 3, type: 'tool-result', text: 'No errors, 0 failures' },
    { seq: 4, type: 'turn-error', text: 'timeout' },
    { seq: 5, type: 'custom<event>', text: 'disk' },
  ])
  viewer.data = { knowledge: [], timelines: { s: items } }
  const nodes = { kind: {}, query: {}, count: {}, sess: { value: 's' }, tl: {} }
  const document = { getElementById: id => nodes[id] }
  const script = viewer.render().match(/<script>([^]*?)<\/script>/)[1]
  const { show, resetFilters } = runInNewContext(script + '\n;({ show, resetFilters })', { document })
  assert.match(nodes.kind.innerHTML, /custom&lt;event&gt;/)
  nodes.kind.value = 'errors'
  show()
  assert.equal(nodes.count.textContent, '2 / 5 条')
  assert.match(nodes.tl.innerHTML, /疑似错误.*ERROR: disk.*timeout/)
  assert.equal(nodes.tl.innerHTML.match(/疑似错误/g).length, 1)
  nodes.query.value = ' DISK '
  show()
  assert.equal(nodes.count.textContent, '1 / 5 条')
  nodes.kind.value = 'kind:custom<event>'
  show()
  assert.match(nodes.tl.innerHTML, /custom&lt;event&gt;/)
  resetFilters()
  show()
  assert.equal(nodes.count.textContent, '5 / 5 条')
})
