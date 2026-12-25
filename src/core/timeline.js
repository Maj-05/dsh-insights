/**
 * 会话时间线构建 —— 把 DSH session 事件投影成可读时间线。
 * 纯函数、零依赖，可 Node 单测。
 *
 * DSH 事件信封：{ seq, type, timestamp, sessionId, ...payload }
 * 未知类型按 ignorable 处理，不丢信息。
 */

const KNOWN = new Set([
  'user', 'assistant', 'tool-call', 'tool-result', 'command', 'context',
  'compaction', 'system-prompt', 'turn-trigger', 'turn-end', 'turn-error',
  'question-reply', 'steering', 'agent/inbox/inserted', 'workflow-run',
])

/** 构建一个时间线项：{ seq, at, kind, title, detail, actors } */
export function projectEvent(event) {
  if (!event || typeof event !== 'object') return null
  const type = event.type || event.kind || 'unknown'
  const at = event.timestamp ?? event.at ?? event.time ?? Date.now()
  const item = {
    seq: event.seq ?? event.sequence ?? null,
    at,
    kind: type,
    title: titleOf(type, event),
    detail: detailOf(type, event),
    actors: actorOf(event),
    known: KNOWN.has(type),
  }
  return item
}

function titleOf(type, e) {
  switch (type) {
    case 'user': return '用户消息'
    case 'assistant': return '助手回复'
    case 'tool-call': return `调用工具：${e.name || e.tool || '?'}`
    case 'tool-result': return `工具结果：${e.name || e.tool || '?'}`
    case 'command': return `命令：${e.line || e.command || ''}`
    case 'compaction': return '上下文压缩'
    case 'context': return '上下文注入'
    case 'system-prompt': return '系统提示词'
    case 'turn-trigger': return '回合开始'
    case 'turn-end': return '回合结束'
    case 'turn-error': return '回合出错'
    case 'question-reply': return '问题回答'
    case 'workflow-run': return `工作流：${e.name || ''}`
    default: return type
  }
}

function detailOf(type, e) {
  const text = e.text || e.content || e.message || e.output || e.result || e.summary || e.detail
  if (text == null) return ''
  if (typeof text === 'string') return text.slice(0, 600)
  try { return JSON.stringify(text).slice(0, 600) } catch { return String(text).slice(0, 600) }
}

function actorOf(e) {
  const a = []
  if (e.agent) a.push(String(e.agent))
  if (e.model) a.push(String(e.model))
  return a
}

function timeMs(at) {
  if (typeof at === 'string' && /^-?\d+$/.test(at)) return Number(at)
  return new Date(at).getTime()
}

/** 序号齐全时按 seq 排序，否则统一用时间，避免混用序号和毫秒。 */
export function buildTimeline(events = []) {
  const items = events.map(projectEvent).filter(Boolean)
  if (items.every(item => item.seq != null)) {
    items.sort((a, b) => a.seq - b.seq)
  } else {
    const key = item => {
      const ms = timeMs(item.at)
      return Number.isFinite(ms) ? ms : Infinity
    }
    items.sort((a, b) => key(a) - key(b))
  }
  return items
}

/**
 * 记忆溯源：为一条知识找到它在时间线里的"诞生现场"。
 *
 * 知识条目本身只记 `sessionId` + `seq`（抽取它的那条事件）。真正有用的不是
 * 那一条，而是它前后发生了什么 —— 谁说的、之前调了什么工具、之后做了什么
 * 决定。这里把窗口展开，并把命中的那一条标出来，让 Web 端可以高亮跳转。
 *
 * window 是前后各取多少条；默认 3，足够看见因果，又不至于淹没重点。
 */
export function provenanceOf(knowledge, timelines, { window = 3 } = {}) {
  if (!knowledge || typeof knowledge !== 'object') return null
  const sessionId = knowledge.sessionId
  if (!sessionId) return null
  const items = timelines?.[sessionId]
  if (!Array.isArray(items) || items.length === 0) {
    return { sessionId, found: false, seq: knowledge.seq ?? null, items: [], index: -1 }
  }

  // 优先按 seq 精确匹配；知识来自没有 seq 的老事件时退化为按文本包含查找。
  let index = -1
  if (knowledge.seq != null) index = items.findIndex((it) => it.seq === knowledge.seq)
  if (index === -1 && knowledge.text) {
    const needle = String(knowledge.text).slice(0, 40)
    index = items.findIndex((it) => String(it.detail || '').includes(needle))
  }

  if (index === -1) {
    return { sessionId, found: false, seq: knowledge.seq ?? null, items: [], index: -1 }
  }

  const start = Math.max(0, index - window)
  const end = Math.min(items.length, index + window + 1)
  return {
    sessionId,
    found: true,
    seq: items[index].seq ?? knowledge.seq ?? null,
    index,          // 命中项在完整时间线里的下标
    start,          // 窗口在完整时间线里的起点
    items: items.slice(start, end),
  }
}

/** 时间线统计 */
export function timelineStats(items) {
  const byKind = {}
  let toolCalls = 0, toolErrors = 0
  for (const it of items) {
    byKind[it.kind] = (byKind[it.kind] || 0) + 1
    if (it.kind === 'tool-call') toolCalls++
    if (it.kind === 'tool-result' && /error|fail/i.test(it.detail)) toolErrors++
  }
  const duration = timeMs(items.at(-1)?.at) - timeMs(items[0]?.at)
  return {
    total: items.length,
    byKind,
    toolCalls,
    toolErrors,
    durationMs: Number.isFinite(duration) ? duration : 0,
  }
}
