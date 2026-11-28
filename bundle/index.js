/**
 * DSH Insights —— Host 插件：跨会话知识库 + 会话时间线。
 *
 * 规则遵循：session log 是唯一真相源；本插件从 session/event 派生状态，
 * 不追加新事件类型、不改写 log。知识存到自己的 storage domain（可选注入）。
 */
import { projectEvent, buildTimeline, timelineStats } from '../core/timeline.js'
import { extractFromTimeline, KnowledgeBase } from '../core/knowledge.js'

export function apply(ctx) {
  const log = ctx.logger
  const kb = new KnowledgeBase()
  const timelines = new Map() // sessionId -> items[]
  let storage = null

  // 可选持久化：若 profile 暴露 storageDomain，则用它；否则纯内存
  const domain = ctx.get && ctx.get('storageDomain')
  const ready = domain
    ? domain.open({ name: 'dsh-insights', version: 1 }).then(d => { storage = d }).catch(() => {})
    : Promise.resolve()

  async function persist() {
    if (!storage) return
    try {
      // 不同 storage domain API 形态可能不同，用最宽松的调用
      const data = { knowledge: kb.toJSON(), timelines: [...timelines] }
      if (storage.set) await storage.set('state', data)
      else if (storage.put) await storage.put('state', data)
    } catch (e) { if (log) log.warn(`[insights] 持久化失败: ${e.message}`) }
  }

  // 订阅会话事件（post-commit feed）
  if (ctx.on) {
    ctx.on('session/event', function (session, event) {
      try {
        const sid = session && (session.id || session.sessionId)
        if (!sid) return
        const item = projectEvent(event)
        if (!item) return
        const list = timelines.get(sid) || []
        list.push(item)
        if (list.length > 2000) list.shift()
        timelines.set(sid, list)

        // 知识提取（增量：只处理新事件）
        const found = extractFromTimeline([item], { sessionId: sid })
        kb.add(found)
      } catch (e) { if (log) log.warn(`[insights] 事件处理失败: ${e.message}`) }
    })
  }

  // 提供 agent 工具：检索知识 / 查看时间线
  if (ctx.tools && ctx.tools.register) {
    ctx.tools.register({
      name: 'insights_search',
      description: 'Search durable knowledge extracted from past sessions (decisions, todos, bugs, configs).',
      parameters: { type: 'object', properties: { q: { type: 'string' }, type: { type: 'string' } }, required: ['q'] },
      run: async ({ q, type }) => kb.search(q, { type, limit: 20 }),
    })
    ctx.tools.register({
      name: 'insights_timeline',
      description: 'Get the event timeline of a session with stats.',
      parameters: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
      run: async ({ sessionId }) => {
        const items = timelines.get(sessionId) || []
        return { items: items.slice(-200), stats: timelineStats(items) }
      },
    })
  }

  // 供 Web 查看器读取的只读面
  ctx.provide && ctx.provide('insights', {
    knowledge: () => kb.toJSON(),
    stats: () => kb.stats(),
    timeline: id => timelines.get(id) || [],
    sessions: () => [...timelines.keys()],
  })

  ctx.effect && ctx.effect(() => () => { persist() }, 'insights:persist')
  if (log) log.info('[insights] loaded')
}
