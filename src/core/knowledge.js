/**
 * 知识提取 —— 从会话时间线抽取可跨会话复用的知识条目。
 * 规则驱动（不依赖 LLM），确定、可测试；LLM 增强留给可选步骤。
 */

const PATTERNS = [
  { type: 'decision', re: /(决定|选择|采用|改用|决定用|最终方案)[:：]?\s*(.{4,120})/g, label: '决策' },
  { type: 'conclusion', re: /(结论|确认|结论是|发现)[:：]?\s*(.{4,120})/g, label: '结论' },
  { type: 'todo', re: /(TODO|待办|下次|之后要|需要补|未完成)[:：]?\s*(.{4,120})/gi, label: '待办' },
  { type: 'bug', re: /(bug|错误|报错|失败|问题)[:：]?\s*(.{4,120})/gi, label: '问题' },
  { type: 'config', re: /(配置|设置为|改成|参数)[:：]?\s*(.{4,120})/g, label: '配置' },
]

/** 从一段文本抽取知识候选 */
export function extractFromText(text, meta = {}) {
  const out = []
  const src = String(text || '')
  for (const p of PATTERNS) {
    p.re.lastIndex = 0
    let m
    while ((m = p.re.exec(src)) !== null) {
      out.push({
        id: `k_${meta.sessionId || 's'}_${meta.seq || out.length}_${out.length}`,
        type: p.type,
        label: p.label,
        text: String(m[m.length - 1] || m[0]).trim(),
        sessionId: meta.sessionId || null,
        seq: meta.seq ?? null,
        at: meta.at || Date.now(),
      })
      if (out.length > 200) break
    }
  }
  return out
}

/** 从时间线批量抽取 */
export function extractFromTimeline(items, { sessionId } = {}) {
  const out = []
  for (const it of items) {
    // 只从用户消息、助手回复、工具结果、命令里抽
    if (!['user', 'assistant', 'tool-result', 'command', 'context'].includes(it.kind)) continue
    out.push(...extractFromText(it.detail, { sessionId, seq: it.seq, at: it.at }))
  }
  return out
}

/** 知识库：去重 + 检索 */
export class KnowledgeBase {
  constructor() { this.items = [] }

  add(entries) {
    for (const e of entries) {
      const dup = this.items.find(x => x.type === e.type && x.text === e.text)
      if (!dup) this.items.push(e)
    }
    return this.items.length
  }

  search(query, { type, limit = 20 } = {}) {
    const q = String(query || '').toLowerCase().trim()
    let list = this.items
    if (type) list = list.filter(x => x.type === type)
    if (q) {
      list = list.map(x => ({ x, score: score(x, q) })).filter(o => o.score > 0).sort((a, b) => b.score - a.score).map(o => o.x)
    }
    return list.slice(0, limit)
  }

  stats() {
    const byType = {}
    for (const x of this.items) byType[x.type] = (byType[x.type] || 0) + 1
    return { total: this.items.length, byType }
  }

  toJSON() { return this.items }
  static fromJSON(items) { const kb = new KnowledgeBase(); kb.items = Array.isArray(items) ? items : []; return kb }
}

function score(item, q) {
  const hay = item.text.toLowerCase()
  let s = 0
  for (const t of q.split(/\s+/).filter(Boolean)) if (hay.includes(t)) s += 1
  if (item.label && q.includes(item.label.toLowerCase())) s += 0.5
  return s
}
