import test from 'node:test'
import assert from 'node:assert/strict'
import { projectEvent, buildTimeline, timelineStats, provenanceOf } from '../src/core/timeline.js'
import { extractFromText, extractFromTimeline, KnowledgeBase } from '../src/core/knowledge.js'

test('projectEvent 映射常见事件', () => {
  const e = projectEvent({ type: 'user', seq: 1, timestamp: '2026-01-01T00:00:00Z', text: '你好' })
  assert.equal(e.kind, 'user')
  assert.equal(e.title, '用户消息')
  assert.equal(e.detail, '你好')
  assert.equal(e.known, true)
})

test('projectEvent 未知事件保留', () => {
  const e = projectEvent({ type: 'custom/thing', seq: 2, at: 100, text: 'x' })
  assert.equal(e.known, false)
  assert.equal(e.kind, 'custom/thing')
})

test('工具调用/结果标题', () => {
  assert.match(projectEvent({ type: 'tool-call', name: 'bash' }).title, /bash/)
  assert.match(projectEvent({ type: 'tool-result', tool: 'edit' }).title, /edit/)
})

test('buildTimeline 按 seq 排序', () => {
  const tl = buildTimeline([
    { type: 'user', seq: 3, text: 'c' },
    { type: 'assistant', seq: 1, text: 'a' },
    { type: 'tool-call', seq: 2, name: 'x' },
  ])
  assert.deepEqual(tl.map(x => x.seq), [1, 2, 3])
})

test('无序号的 ISO 时间戳按实际时刻排序，保留原时间和正确时长', () => {
  const later = '2026-01-01T00:00:05Z'
  const earlier = '2026-01-01T08:00:00+08:00'
  const tl = buildTimeline([{ timestamp: later }, { timestamp: earlier }])
  assert.deepEqual(tl.map(x => x.at), [earlier, later])
  assert.equal(timelineStats(tl).durationMs, 5000)
})

test('混合序号的时间线不把序号当毫秒，保留零时间戳', () => {
  const tl = buildTimeline([{ seq: 1, at: 2000 }, { timestamp: 0 }, { at: 1000 }])
  assert.deepEqual(tl.map(x => x.at), [0, 1000, 2000])
  assert.equal(timelineStats(tl).durationMs, 2000)
})

test('timelineStats 统计', () => {
  const tl = buildTimeline([
    { type: 'user', seq: 1, at: 1000, text: 'a' },
    { type: 'tool-call', seq: 2, at: 2000, name: 'x' },
    { type: 'tool-result', seq: 3, at: 3000, detail: 'Error: fail' },
    { type: 'assistant', seq: 4, at: 5000, text: 'b' },
  ])
  const s = timelineStats(tl)
  assert.equal(s.total, 4)
  assert.equal(s.toolCalls, 1)
  assert.equal(s.toolErrors, 1)
  assert.equal(s.durationMs, 4000)
})

test('extractFromText 抽取决策/待办/问题', () => {
  const items = extractFromText('我们决定用 SQLite 做存储。下次要补上索引。遇到一个 bug 是路径转义。', { sessionId: 's1', seq: 1 })
  const types = items.map(x => x.type)
  assert.ok(types.includes('decision'))
  assert.ok(types.includes('todo'))
  assert.ok(types.includes('bug'))
})

test('extractFromTimeline 只从相关事件抽取', () => {
  const tl = buildTimeline([
    { type: 'user', seq: 1, text: '结论：需要加缓存。' },
    { type: 'turn-end', seq: 2, text: '结论：这条不应被抽。' },
  ])
  const out = extractFromTimeline(tl, { sessionId: 's1' })
  assert.ok(out.length >= 1)
  assert.ok(out.every(x => x.text.includes('需要加缓存') || x.text.includes('缓存')))
})

test('KnowledgeBase 去重/检索/统计/序列化', () => {
  const kb = new KnowledgeBase()
  kb.add(extractFromText('决定用 TypeScript。决定用 TypeScript。配置 min=1。', { sessionId: 's1' }))
  assert.equal(kb.stats().total, 2) // 去重
  const r = kb.search('typescript')
  assert.ok(r.length >= 1)
  assert.ok(kb.stats().byType.decision >= 1)
  const json = kb.toJSON()
  const kb2 = KnowledgeBase.fromJSON(json)
  assert.equal(kb2.stats().total, kb.stats().total)
})


test('provenanceOf 按 seq 定位并展开前后窗口', () => {
  const tl = buildTimeline([
    { type: 'user', seq: 1, at: 1000, text: 'a' },
    { type: 'user', seq: 2, at: 2000, text: '结论：用 SQLite。' },
    { type: 'tool-call', seq: 3, at: 3000, name: 'bash' },
    { type: 'assistant', seq: 4, at: 4000, text: 'b' },
    { type: 'user', seq: 5, at: 5000, text: '决定改用 FTS5。' },
    { type: 'turn-end', seq: 6, at: 6000 },
  ])
  const k = { type: 'decision', text: '改用 FTS5', sessionId: 's1', seq: 5 }
  const p = provenanceOf(k, { s1: tl }, { window: 1 })
  assert.equal(p.found, true)
  assert.equal(p.index, 4)
  assert.equal(p.seq, 5)
  assert.equal(p.items.length, 3)
  assert.equal(p.items[1].seq, 5)
})

test('provenanceOf 在 seq 缺失时退化为文本匹配', () => {
  const tl = buildTimeline([
    { type: 'user', seq: 1, at: 1000, text: '无关' },
    { type: 'user', seq: 2, at: 2000, text: '这里提到 Durable Knowledge 的设计' },
  ])
  const p = provenanceOf({ text: 'Durable Knowledge', sessionId: 's1', seq: null }, { s1: tl })
  assert.equal(p.found, true)
  assert.equal(p.seq, 2)
})

test('provenanceOf 在会话/命中项缺失时安全返回', () => {
  assert.equal(provenanceOf(null, {}), null)
  assert.equal(provenanceOf({ sessionId: null }, {}), null)
  const miss = provenanceOf({ sessionId: 'nope', seq: 9 }, {})
  assert.equal(miss.found, false)
  const noHit = provenanceOf({ sessionId: 's1', seq: 99, text: 'zzz' }, { s1: [{ seq: 1, at: 1, detail: 'x' }] })
  assert.equal(noHit.found, false)
})

test('provenanceOf 窗口不越界', () => {
  const tl = buildTimeline([{ type: 'user', seq: 1, at: 1, text: 'only' }])
  const p = provenanceOf({ sessionId: 's1', seq: 1, text: 'only' }, { s1: tl }, { window: 5 })
  assert.equal(p.start, 0)
  assert.equal(p.items.length, 1)
})
